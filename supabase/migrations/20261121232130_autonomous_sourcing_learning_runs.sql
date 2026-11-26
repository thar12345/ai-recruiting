begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-647. After a batch of Member decisions the learning agent reads them with
-- the Role's current learnings and drafts the Role's next learnings version. A
-- run is one such pass for one Role: a row of intent, a job run, an outbox event
-- and an audit row are written by a cron's transaction, and a background function
-- does the rest. The decisions the agent will read are saved before the call, the
-- AI run is written before the paid call, and a version is only written when
-- every agent line cites at least three decisions that agree, never one of a
-- Member's lines, and fits the limit. A Member's save that lands first wins: the
-- agent's answer is discarded and its cost is kept.
--
-- Every new cycle pins the learnings version in force, and the judge reads that
-- version through a new worker door. The agent's prompt stays inactive, so the
-- cron queues nothing and spends nothing until a later reviewed change activates
-- it.

do $check$
declare
  table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_learnings',
    'autonomous_sourcing_learning_versions',
    'autonomous_sourcing_learning_lines',
    'autonomous_sourcing_learning_line_decisions',
    'autonomous_sourcing_learning_examples',
    'autonomous_sourcing_learning_dismissals',
    'autonomous_sourcing_cycles',
    'autonomous_sourcing_judgements',
    'autonomous_sourcing_results',
    'autonomous_sourcing_review_decisions',
    'autonomous_sourcing_settings',
    'autonomous_sourcing_target_companies',
    'autonomous_sourcing_policy_versions',
    'role_brains',
    'role_brain_items',
    'ai_prompt_versions',
    'ai_runs',
    'ai_run_sources',
    'job_runs',
    'outbox_events',
    'audit_events',
    'roles',
    'companies'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the autonomous sourcing learning runs rely on is missing: %',
        table_name;
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.request_autonomous_sourcing_cycle(uuid,uuid,uuid,uuid,uuid)')
      is null
    or pg_catalog.to_regprocedure('private.open_autonomous_sourcing_cycle(uuid,uuid,text)')
      is null
    or pg_catalog.to_regprocedure(
      'private.settle_autonomous_sourcing_judgement_batch(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)')
      is null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_judgement_batch(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_whole_words(text,integer)')
      is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_month_spend_micro_usd(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_role_inflight_micro_usd(uuid)') is null
    or pg_catalog.to_regprocedure('private.ai_run_cost_is_valid(bigint,text)') is null
    or pg_catalog.to_regprocedure('private.record_ai_run_cost(uuid,boolean,bigint,text)')
      is null
    or pg_catalog.to_regprocedure('private.ai_run_is_open(uuid)') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null then
    raise exception 'A function the autonomous sourcing learning runs rely on is missing.';
  end if;
  if (select pg_catalog.count(*)
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in ('learning_lines_max', 'learning_examples_max')
        and not attribute_row.attisdropped) <> 2
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and attribute_row.attname = 'reject_sample_drawn_at'
        and not attribute_row.attisdropped)
    or not exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'autonomous_sourcing_learning'
        and prompt_row.version_number = 1) then
    raise exception 'A column or the prompt the autonomous sourcing learning runs rely on is missing.';
  end if;
  if pg_catalog.to_regclass('app.autonomous_sourcing_learning_runs') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_learning_run_decisions') is not null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.enqueue_due_autonomous_sourcing_learning_runs(integer,uuid)') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'decision_batch_min', 'cycle_decided_percent', 'learning_decisions_max')
        and not attribute_row.attisdropped) then
    raise exception 'The autonomous sourcing learning runs already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. When a Role is due, and how many decisions a run reads
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no
-- row trigger, so version 1 reads 10, 80 and 150 without an update and every
-- insert that lists its own columns keeps working.
alter table app.autonomous_sourcing_policy_versions
  add column decision_batch_min smallint not null default 10,
  add column cycle_decided_percent smallint not null default 80,
  add column learning_decisions_max smallint not null default 150,
  add constraint autonomous_sourcing_policy_versions_learning_trigger_check check (
    decision_batch_min between 1 and 100
    and cycle_decided_percent between 1 and 100
    and learning_decisions_max between 10 and 500);

comment on column app.autonomous_sourcing_policy_versions.decision_batch_min is
  'The fewest new Member decisions that make a Role due for a learning run on their own, from 1 to 100. Shared with the sweep that starts the next cycle.';
comment on column app.autonomous_sourcing_policy_versions.cycle_decided_percent is
  'The share, in whole percent, of the results a Role''s latest ended cycle showed that Members must have decided before the learning run starts for that cycle with fewer new decisions than the batch, from 1 to 100. Shared with the sweep that starts the next cycle.';
comment on column app.autonomous_sourcing_policy_versions.learning_decisions_max is
  'The most current decisions one learning run reads, newest first, from 10 to 500.';

-- ---------------------------------------------------------------------------
-- 2. Runs, and the decisions each one read
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_learning_runs (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  job_run_id uuid not null,
  trigger_kind text not null,
  trigger_cycle_id uuid,
  status text not null default 'queued',
  error_code text,
  base_version_id uuid,
  base_lock_version bigint,
  role_brain_version_id uuid,
  policy_version_id uuid,
  prompt_version_id uuid,
  current_ai_run_id uuid,
  attempt_count smallint not null default 0,
  ai_cost_micro_usd bigint not null default 0,
  result_version_id uuid,
  new_decision_count integer not null default 0,
  decisions_sent integer not null default 0,
  human_lines_kept smallint not null default 0,
  lines_written smallint not null default 0,
  examples_written smallint not null default 0,
  examples_filled smallint not null default 0,
  dropped_uncited integer not null default 0,
  dropped_mixed_outcome integer not null default 0,
  dropped_protected integer not null default 0,
  dropped_personal_data integer not null default 0,
  dropped_duplicate integer not null default 0,
  dropped_dismissed integer not null default 0,
  dropped_over_limit integer not null default 0,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  active_role_id uuid generated always as (
    case when status in ('queued', 'drafting') then role_id end
  ) stored,
  constraint autonomous_sourcing_learning_runs_pkey primary key (id),
  constraint autonomous_sourcing_learning_runs_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_learning_runs_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_learning_runs_job_run_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint autonomous_sourcing_learning_runs_job_run_key unique (job_run_id),
  constraint autonomous_sourcing_learning_runs_cycle_fkey
    foreign key (trigger_cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_runs_base_version_fkey
    foreign key (base_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_runs_brain_fkey
    foreign key (role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  constraint autonomous_sourcing_learning_runs_policy_fkey
    foreign key (policy_version_id)
    references app.autonomous_sourcing_policy_versions (id) on delete restrict,
  constraint autonomous_sourcing_learning_runs_prompt_fkey
    foreign key (prompt_version_id) references app.ai_prompt_versions (id) on delete restrict,
  constraint autonomous_sourcing_learning_runs_ai_run_fkey
    foreign key (current_ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint autonomous_sourcing_learning_runs_ai_run_key unique (current_ai_run_id),
  constraint autonomous_sourcing_learning_runs_result_version_fkey
    foreign key (result_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_runs_result_version_key
    unique (result_version_id, role_id),
  constraint autonomous_sourcing_learning_runs_trigger_check check (
    trigger_kind in ('decision_batch', 'cycle_decided')),
  constraint autonomous_sourcing_learning_runs_trigger_cycle_check check (
    (trigger_kind = 'cycle_decided') = (trigger_cycle_id is not null)),
  constraint autonomous_sourcing_learning_runs_status_check check (
    status in ('queued', 'drafting', 'completed', 'superseded', 'failed')),
  constraint autonomous_sourcing_learning_runs_error_check check (
    error_code is null or error_code in (
      'not_enabled', 'role_inactive', 'role_brain_not_approved', 'prompt_unavailable',
      'monthly_cap_reached', 'no_decisions', 'configuration_unavailable',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_permission_denied', 'provider_rate_limited', 'provider_refused',
      'provider_timeout', 'provider_unavailable', 'provider_unknown_failure',
      'provider_incomplete', 'output_invalid', 'attempt_interrupted',
      'completion_refused', 'dispatch_lost', 'workflow_retries_exhausted')),
  constraint autonomous_sourcing_learning_runs_failed_check check (
    (error_code is not null) = (status = 'failed')),
  constraint autonomous_sourcing_learning_runs_result_check check (
    (result_version_id is not null) = (status = 'completed')),
  constraint autonomous_sourcing_learning_runs_ended_check check (
    (status in ('completed', 'superseded', 'failed')) = (completed_at is not null)),
  constraint autonomous_sourcing_learning_runs_pins_check check (
    (base_lock_version is not null) = (prompt_version_id is not null)
    and (base_lock_version is not null) = (role_brain_version_id is not null)
    and (base_lock_version is not null) = (policy_version_id is not null)
    and (base_version_id is null or base_lock_version is not null)
    and (status in ('queued', 'drafting', 'failed') or base_lock_version is not null)),
  constraint autonomous_sourcing_learning_runs_attempts_check check (
    attempt_count between 0 and 2),
  constraint autonomous_sourcing_learning_runs_counts_check check (
    new_decision_count >= 0 and decisions_sent >= 0 and human_lines_kept >= 0
    and lines_written >= 0 and examples_written >= 0 and examples_filled >= 0
    and dropped_uncited >= 0 and dropped_mixed_outcome >= 0 and dropped_protected >= 0
    and dropped_personal_data >= 0 and dropped_duplicate >= 0
    and dropped_dismissed >= 0 and dropped_over_limit >= 0),
  constraint autonomous_sourcing_learning_runs_cost_check check (
    ai_cost_micro_usd between 0 and 1000000000),
  constraint autonomous_sourcing_learning_runs_lock_check check (lock_version >= 0)
);

comment on table app.autonomous_sourcing_learning_runs is
  'PRO-647. One run of the learning agent for one Role: it reads the newest current Member decisions beside the Role''s learnings and drafts the next learnings version. It pins the learnings version and lock version it started from, the approved Role Brain version, the policy version and the prompt version, so a later edit never changes what the run used. A Member''s save that lands first makes the run superseded: nothing is written and the cost is kept. At most one run per Role is active. Holds counts, cost and closed codes, no decision text, no line text and no personal data. Written through security definer doors only.';
comment on column app.autonomous_sourcing_learning_runs.trigger_kind is
  'PRO-647. decision_batch when the Role had at least decision_batch_min new decisions, cycle_decided when its latest ended cycle was decided at least cycle_decided_percent and no completed or failed run had learned from that cycle.';
comment on column app.autonomous_sourcing_learning_runs.trigger_cycle_id is
  'PRO-647. The ended cycle a cycle_decided run was queued for. Null for a decision_batch run.';
comment on column app.autonomous_sourcing_learning_runs.base_lock_version is
  'PRO-647. The lock version of the Role''s learnings pointer when the first attempt began, 0 for a Role with no learnings. Completion compares it with the pointer under the pointer''s lock: a different value means a Member saved first. Null until the first attempt begins.';
comment on column app.autonomous_sourcing_learning_runs.base_version_id is
  'PRO-647. The learnings version the run started from, whose lines the agent was given. Null for a Role with no learnings yet, and until the first attempt begins.';
comment on column app.autonomous_sourcing_learning_runs.current_ai_run_id is
  'PRO-647. The AI run of the latest attempt. A run makes at most two attempts: an invalid answer is charged and asked for once more.';
comment on column app.autonomous_sourcing_learning_runs.ai_cost_micro_usd is
  'PRO-647. What the agent calls cost, in millionths of a US dollar: the calculated cost, or the reserve when a call was paid for and its cost is unknown or lost to a crash. Counted in the Role''s month spend, a superseded run''s too.';
comment on column app.autonomous_sourcing_learning_runs.new_decision_count is
  'PRO-647. How many current decisions were newer than the learnings'' watermark when the run was queued.';
comment on column app.autonomous_sourcing_learning_runs.dropped_duplicate is
  'PRO-647. Agent lines dropped because they repeat or rewrite a Member''s line, or repeat a line already kept. The application screens and counts; the database re-checks citations, outcomes, limits, Member lines and examples itself.';
comment on column app.autonomous_sourcing_learning_runs.active_role_id is
  'PRO-647. The Role while the run is queued or drafting, else null. Its unique index is the one-active-run-per-Role rule; a stored generated column rather than a partial index on role_id, because a unique index on a column that composite foreign keys name reads to Prisma as total and infers those relations one-to-one, which is false (PRO-92).';

create unique index autonomous_sourcing_learning_runs_one_active_key
  on app.autonomous_sourcing_learning_runs (active_role_id);
create index autonomous_sourcing_learning_runs_role_idx
  on app.autonomous_sourcing_learning_runs (role_id, created_at desc);
create index autonomous_sourcing_learning_runs_cycle_idx
  on app.autonomous_sourcing_learning_runs (trigger_cycle_id)
  where trigger_cycle_id is not null;

create table app.autonomous_sourcing_learning_run_decisions (
  run_id uuid not null,
  role_id uuid not null,
  ref_number smallint not null,
  decision_id uuid not null,
  decision text not null,
  judge_verdict text,
  kind text not null,
  decided_at timestamptz not null,
  constraint autonomous_sourcing_learning_run_decisions_pkey
    primary key (run_id, ref_number),
  constraint autonomous_sourcing_learning_run_decisions_decision_key
    unique (run_id, decision_id),
  constraint autonomous_sourcing_learning_run_decisions_run_fkey
    foreign key (run_id, role_id)
    references app.autonomous_sourcing_learning_runs (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_run_decisions_decision_fkey
    foreign key (decision_id, role_id)
    references app.autonomous_sourcing_review_decisions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_learning_run_decisions_ref_check check (
    ref_number between 1 and 500),
  constraint autonomous_sourcing_learning_run_decisions_decision_check check (
    decision in ('approved', 'rejected')),
  constraint autonomous_sourcing_learning_run_decisions_verdict_check check (
    judge_verdict is null or judge_verdict in ('strong', 'maybe', 'no')),
  constraint autonomous_sourcing_learning_run_decisions_kind_check check (
    kind in ('reject', 'approval', 'overrule'))
);

comment on table app.autonomous_sourcing_learning_run_decisions is
  'PRO-647. The decisions one learning run read, immutable: the ref the agent knew each by (d1 is the newest), the decision, what the judge had said and the example kind, saved before the agent is called. A decision a Member changed afterwards does not alter a running answer; the change is a newer decision the next run reads. Both keys carry the Role, so a run cannot read or cite another Role''s decision. Holds ids and codes; the note is read from the immutable decision.';
comment on column app.autonomous_sourcing_learning_run_decisions.ref_number is
  'PRO-647. The number behind the agent''s ref d<number>, newest decision first, from 1. Stable across a run''s two attempts.';

create index autonomous_sourcing_learning_run_decisions_decision_idx
  on app.autonomous_sourcing_learning_run_decisions (decision_id);

create trigger autonomous_sourcing_learning_run_decisions_immutable
  before update or delete on app.autonomous_sourcing_learning_run_decisions
  for each row execute function private.reject_immutable_product_row();

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_learning_runs',
    'autonomous_sourcing_learning_run_decisions'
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
-- 3. The job run of a learning run
-- ---------------------------------------------------------------------------

-- The claim sets the token with processing and every exit clears it in the same
-- update, so a leased job can never be observed half-claimed.
alter table app.job_runs
  add constraint job_runs_autonomous_sourcing_learning_shape_check check (
    job_type <> 'update-autonomous-sourcing-learnings-v1' or (
      workload_lane = 'bulk'
      and subject_type = 'autonomous_sourcing_learning_run'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_autonomous_sourcing_learning_shape_check;

-- ---------------------------------------------------------------------------
-- 4. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- What one agent attempt holds against the Role's monthly cap before its cost is
-- known, and is charged when the cost is unpriced, unknown or lost to a crash:
-- about 25,000 input tokens (5 cents) and 16,000 output tokens, reasoning
-- included (16 cents), rounded up to twenty-five cents.
create function private.autonomous_sourcing_learning_reserve_micro_usd()
returns bigint
language sql
immutable
set search_path = ''
as $function$
  select 250000::bigint;
$function$;

-- What a decision says about the judge: a Member who approves what the judge
-- rejected, or rejects what it rated strong, overruled it. The domain holds the
-- same rule, and a pgTAP case compares every combination.
create function private.autonomous_sourcing_learning_example_kind(
  p_decision text,
  p_judge_verdict text
)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case p_decision
    when 'approved' then case when p_judge_verdict = 'no' then 'overrule' else 'approval' end
    when 'rejected' then case when p_judge_verdict = 'strong' then 'overrule' else 'reject' end
  end;
$function$;

-- The learnings version in force for a Role, or null. A cycle pins it when it
-- opens. The read takes no lock, so a completion committing at the same moment
-- yields either committed version.
create function private.autonomous_sourcing_current_learnings_version(p_role_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select pointer_row.current_version_id
  from app.autonomous_sourcing_learnings as pointer_row
  where pointer_row.role_id = p_role_id;
$function$;

-- How many current decisions of a Role are newer than the watermark of the
-- learnings in force. A decision is current when no later decision supersedes it,
-- and newer when its (decided_at, id) is past the watermark. A Role with no
-- learnings, or a version with no watermark, counts every current decision.
create function private.autonomous_sourcing_learning_new_decision_count(p_role_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.count(*)::integer
  from app.autonomous_sourcing_review_decisions as decision_row
  left join app.autonomous_sourcing_learnings as pointer_row
    on pointer_row.role_id = decision_row.role_id
  left join app.autonomous_sourcing_learning_versions as version_row
    on version_row.id = pointer_row.current_version_id
    and version_row.role_id = pointer_row.role_id
  where decision_row.role_id = p_role_id
    and not exists (
      select 1 from app.autonomous_sourcing_review_decisions as later_row
      where later_row.supersedes_decision_id = decision_row.id)
    and (version_row.decisions_through_at is null
      or (decision_row.decided_at, decision_row.id)
        > (version_row.decisions_through_at, version_row.decisions_through_id));
$function$;

-- The results a cycle showed to Members, and how many of them have a decision.
-- Shown is a result the cycle's judge judged strong or maybe, or no and drawn into
-- the reject sample. Decided is a shown result with any decision: a changed mind
-- is a newer decision of the same result, so the result stays decided. The next
-- cycle's sweep reads the same share.
create function private.autonomous_sourcing_cycle_decided_share(p_cycle_id uuid)
returns table (shown_count integer, decided_count integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    pg_catalog.count(distinct result_row.id)::integer,
    (pg_catalog.count(distinct result_row.id) filter (
      where exists (
        select 1 from app.autonomous_sourcing_review_decisions as decision_row
        where decision_row.result_id = result_row.id)))::integer
  from app.autonomous_sourcing_judgements as judgement_row
  join app.autonomous_sourcing_results as result_row
    on result_row.id = judgement_row.result_id
  where judgement_row.cycle_id = p_cycle_id
    and judgement_row.status = 'judged'
    and (judgement_row.verdict in ('strong', 'maybe')
      or (judgement_row.verdict = 'no' and result_row.reject_sample));
$function$;

-- A call a crash left behind is never sent again. An attempt still processing
-- fails as interrupted and the run is charged the reserve, because the provider
-- may have been paid. The caller holds the run.
create function private.interrupt_autonomous_sourcing_learning_run(p_run_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.autonomous_sourcing_learning_runs%rowtype;
  ai_run_record app.ai_runs%rowtype;
  interrupted_time timestamptz := pg_catalog.transaction_timestamp();
begin
  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id;
  if run_record.id is null or run_record.current_ai_run_id is null then
    return;
  end if;
  select ai_row.* into ai_run_record
  from app.ai_runs as ai_row
  where ai_row.id = run_record.current_ai_run_id
  for update;
  if ai_run_record.status in ('pending'::app.work_status, 'processing'::app.work_status) then
    update app.ai_runs as ai_row set
      status = 'failed'::app.work_status,
      error_code = 'workflow_interrupted',
      completed_at = interrupted_time
    where ai_row.id = ai_run_record.id;
    update app.autonomous_sourcing_learning_runs as run_row set
      ai_cost_micro_usd = least(
        run_row.ai_cost_micro_usd
          + private.autonomous_sourcing_learning_reserve_micro_usd(),
        1000000000),
      lock_version = run_row.lock_version + 1,
      updated_at = interrupted_time
    where run_row.id = run_record.id;
  end if;
end
$function$;

-- Ends a run that wrote no version: failed with a closed reason, or superseded by
-- a Member's save. What a crash left in flight is settled first. The caller holds
-- the run and its job run. A completed run is ended by the completion door.
create function private.finish_autonomous_sourcing_learning_run(
  p_run_id uuid,
  p_status text,
  p_error_code text,
  p_job_status text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.autonomous_sourcing_learning_runs%rowtype;
  job_run_record app.job_runs%rowtype;
  finished_time timestamptz := pg_catalog.transaction_timestamp();
begin
  perform private.interrupt_autonomous_sourcing_learning_run(p_run_id);

  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = run_record.job_run_id;

  update app.autonomous_sourcing_learning_runs as run_row set
    status = p_status,
    error_code = p_error_code,
    completed_at = finished_time,
    lock_version = run_row.lock_version + 1,
    updated_at = finished_time
  where run_row.id = run_record.id;

  update app.job_runs as job_row set
    status = p_job_status::app.work_status,
    error_code = case when p_job_status = 'succeeded' then null
      when p_status = 'superseded' then 'stale_superseded'
      else p_error_code end,
    output_summary_json = pg_catalog.jsonb_build_object(
      'status', p_status,
      'errorCode', p_error_code),
    completed_at = finished_time,
    heartbeat_at = finished_time,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json,
    occurred_at
  ) values (
    case when p_status = 'superseded'
      then 'autonomous_sourcing.learning_run_superseded'
      else 'autonomous_sourcing.learning_run_failed' end,
    'autonomous_sourcing_learning_run', run_record.id,
    'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', run_record.role_id,
      'runId', run_record.id,
      'jobRunId', job_run_record.id,
      'status', p_status,
      'errorCode', p_error_code,
      'attemptCount', run_record.attempt_count),
    finished_time);
end
$function$;

-- True only for an answer of exactly the shape the completion door reads: lines
-- of {basedOnLine, decisions, text} and examples as decision numbers. Whether the
-- numbers name decisions the run read, and whether the lines may stand, is the
-- door's to decide against the run.
create function private.autonomous_sourcing_learning_answer_is_valid(p_answer jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  entry jsonb;
  item jsonb;
begin
  if p_answer is null or pg_catalog.jsonb_typeof(p_answer) <> 'object'
    or (select pg_catalog.array_agg(key_row.key_name
        order by key_row.key_name collate pg_catalog."C")
      from pg_catalog.jsonb_object_keys(p_answer) as key_row(key_name))
      is distinct from array['examples', 'lines']::text[]
    or pg_catalog.jsonb_typeof(p_answer -> 'lines') <> 'array'
    or pg_catalog.jsonb_typeof(p_answer -> 'examples') <> 'array'
    or pg_catalog.jsonb_array_length(p_answer -> 'lines') > 50
    or pg_catalog.jsonb_array_length(p_answer -> 'examples') > 50 then
    return false;
  end if;
  for entry in select value from pg_catalog.jsonb_array_elements(p_answer -> 'lines') loop
    if pg_catalog.jsonb_typeof(entry) <> 'object'
      or (select pg_catalog.array_agg(key_row.key_name
          order by key_row.key_name collate pg_catalog."C")
        from pg_catalog.jsonb_object_keys(entry) as key_row(key_name))
        is distinct from array['basedOnLine', 'decisions', 'text']::text[]
      or pg_catalog.jsonb_typeof(entry -> 'text') <> 'string'
      or pg_catalog.jsonb_typeof(entry -> 'decisions') <> 'array'
      or pg_catalog.jsonb_array_length(entry -> 'decisions') > 20 then
      return false;
    end if;
    if pg_catalog.char_length(entry ->> 'text') not between 1 and 300
      or pg_catalog.btrim(entry ->> 'text') <> (entry ->> 'text') then
      return false;
    end if;
    if pg_catalog.jsonb_typeof(entry -> 'basedOnLine') = 'number' then
      if (entry ->> 'basedOnLine') !~ '^[1-9][0-9]?$' then
        return false;
      end if;
    elsif pg_catalog.jsonb_typeof(entry -> 'basedOnLine') <> 'null' then
      return false;
    end if;
    for item in select value from pg_catalog.jsonb_array_elements(entry -> 'decisions') loop
      if pg_catalog.jsonb_typeof(item) <> 'number'
        or (item #>> '{}') !~ '^[1-9][0-9]{0,2}$' then
        return false;
      end if;
    end loop;
  end loop;
  for item in select value from pg_catalog.jsonb_array_elements(p_answer -> 'examples') loop
    if pg_catalog.jsonb_typeof(item) <> 'number'
      or (item #>> '{}') !~ '^[1-9][0-9]{0,2}$' then
      return false;
    end if;
  end loop;
  return true;
end
$function$;

-- True only for the counts the application reports: exactly these keys, each a
-- whole number from 0 to 100000.
create function private.autonomous_sourcing_learning_counts_are_valid(p_counts jsonb)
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
        'droppedUncited', 'examplesFilled']::text[] then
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

-- ---------------------------------------------------------------------------
-- 5. What a run costs the Role
-- ---------------------------------------------------------------------------

-- The Role's spend this UTC month: its cycles' cost, the cost of the lookups that
-- belong to no cycle (Member company checks and recommended proposals), what its
-- target list builds' agent calls cost, and what its learning runs' agent calls
-- cost, a superseded run's included. Same signature, so every caller counts all
-- four.
create or replace function private.autonomous_sourcing_month_spend_micro_usd(p_role_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $function$
  select (
    coalesce((
      select pg_catalog.sum(cycle_row.cost_micro_usd)
      from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.role_id = p_role_id
        and cycle_row.created_at >= pg_catalog.timezone('UTC',
          pg_catalog.date_trunc('month',
            pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))), 0)
    + coalesce((
      select pg_catalog.sum(lookup_row.cost_micro_usd)
      from app.autonomous_sourcing_company_lookups as lookup_row
      where lookup_row.role_id = p_role_id
        and lookup_row.cycle_id is null
        and lookup_row.cost_micro_usd is not null
        and lookup_row.created_at >= pg_catalog.timezone('UTC',
          pg_catalog.date_trunc('month',
            pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))), 0)
    + coalesce((
      select pg_catalog.sum(build_row.ai_cost_micro_usd)
      from app.autonomous_sourcing_target_list_builds as build_row
      where build_row.role_id = p_role_id
        and build_row.created_at >= pg_catalog.timezone('UTC',
          pg_catalog.date_trunc('month',
            pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))), 0)
    + coalesce((
      select pg_catalog.sum(run_row.ai_cost_micro_usd)
      from app.autonomous_sourcing_learning_runs as run_row
      where run_row.role_id = p_role_id
        and run_row.created_at >= pg_catalog.timezone('UTC',
          pg_catalog.date_trunc('month',
            pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))), 0)
  )::bigint;
$function$;

comment on function private.autonomous_sourcing_month_spend_micro_usd(uuid) is
  'PRO-632, PRO-642, PRO-644, PRO-647. What a Role''s autonomous sourcing cost this UTC month: the cost of the cycles created this month, the settled cost of this month''s lookups that belong to no cycle (Member company checks and recommended proposals), the agent cost of this month''s target list builds and the agent cost of this month''s learning runs, superseded ones included. Helper, granted to no runtime.';

-- An agent attempt is paid for before its cost is recorded, so a learning attempt
-- still processing holds the reserve against the cap, as every other call in
-- flight does.
create or replace function private.autonomous_sourcing_role_inflight_micro_usd(p_role_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $function$
  select (
    (select pg_catalog.count(*)
      from app.autonomous_sourcing_company_lookups as lookup_row
      where lookup_row.role_id = p_role_id and lookup_row.status = 'dispatching')
      * private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb)
    + coalesce((
      select pg_catalog.sum(private.autonomous_sourcing_search_reserve_micro_usd(
        search_row.num_results::integer))
      from app.autonomous_sourcing_searches as search_row
      where search_row.role_id = p_role_id and search_row.status = 'dispatched'), 0)
    + (select pg_catalog.count(*)
      from app.autonomous_sourcing_cycle_personas as persona_row
      where persona_row.role_id = p_role_id and persona_row.status = 'drafting')
      * private.autonomous_sourcing_persona_reserve_micro_usd()
    + (select pg_catalog.count(*)
      from app.autonomous_sourcing_judgement_batches as batch_row
      where batch_row.role_id = p_role_id and batch_row.status = 'claimed')
      * private.autonomous_sourcing_judgement_reserve_micro_usd()
    + (select pg_catalog.count(*)
      from app.autonomous_sourcing_target_list_builds as build_row
      join app.ai_runs as run_row on run_row.id = build_row.ai_run_id
      where build_row.role_id = p_role_id
        and run_row.status = 'processing'::app.work_status)
      * private.autonomous_sourcing_build_reserve_micro_usd()
    + (select pg_catalog.count(*)
      from app.autonomous_sourcing_learning_runs as learning_row
      join app.ai_runs as run_row on run_row.id = learning_row.current_ai_run_id
      where learning_row.role_id = p_role_id
        and run_row.status = 'processing'::app.work_status)
      * private.autonomous_sourcing_learning_reserve_micro_usd()
  )::bigint;
$function$;

comment on function private.autonomous_sourcing_role_inflight_micro_usd(uuid) is
  'PRO-642, PRO-644, PRO-647. What a Role holds against its monthly cap for work paid for before its cost is recorded: dispatching lookups, dispatched searches, drafting persona attempts, claimed judgement batches, target list build research runs and learning agent attempts, each at its reserve. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 6. A cycle pins the learnings version in force, and a judgement stamps it
-- ---------------------------------------------------------------------------

-- Each marker is the latest body's own text and must appear exactly once; a
-- replaced body that differs refuses the migration instead of silently skipping a
-- change. Signatures, result shapes and outcome sets stay as they were, so a
-- deployed build calls them as before and its cycles and judgements simply keep
-- the version the database stamps.
do $patch$
declare
  patches text[][] := array[
    -- The web door that requests a cycle for a Member.
    array[
      'private.request_autonomous_sourcing_cycle(uuid,uuid,uuid,uuid,uuid)',
      $old$    insert into app.autonomous_sourcing_cycles (
      id, role_id, cycle_number, status, trigger, policy_version_id,
      role_brain_version_id, job_run_id, requested_by_member_id
    ) values (
      created_cycle_id, p_role_id, next_number, 'queued', 'manual',
      policy_record.id, brain_record.latest_approved_version_id,
      created_job_run_id, p_actor_member_id
    );$old$,
      $new$    insert into app.autonomous_sourcing_cycles (
      id, role_id, cycle_number, status, trigger, policy_version_id,
      role_brain_version_id, job_run_id, requested_by_member_id,
      learnings_version_id
    ) values (
      created_cycle_id, p_role_id, next_number, 'queued', 'manual',
      policy_record.id, brain_record.latest_approved_version_id,
      created_job_run_id, p_actor_member_id,
      private.autonomous_sourcing_current_learnings_version(p_role_id)
    );$new$
    ],
    -- The internal door that opens a cycle from outside a Member's request.
    array[
      'private.open_autonomous_sourcing_cycle(uuid,uuid,text)',
      $old$    insert into app.autonomous_sourcing_cycles (
      id, role_id, cycle_number, status, trigger, policy_version_id,
      role_brain_version_id, job_run_id, requested_by_member_id
    ) values (
      created_cycle_id, p_role_id, next_number, 'queued', p_trigger,
      policy_record.id, brain_record.latest_approved_version_id,
      created_job_run_id, settings_record.enabled_changed_by_member_id
    );$old$,
      $new$    insert into app.autonomous_sourcing_cycles (
      id, role_id, cycle_number, status, trigger, policy_version_id,
      role_brain_version_id, job_run_id, requested_by_member_id,
      learnings_version_id
    ) values (
      created_cycle_id, p_role_id, next_number, 'queued', p_trigger,
      policy_record.id, brain_record.latest_approved_version_id,
      created_job_run_id, settings_record.enabled_changed_by_member_id,
      private.autonomous_sourcing_current_learnings_version(p_role_id)
    );$new$
    ],
    -- A judgement records the learnings version its AI run was given, which the
    -- begin door stamped into the run's manifest. A run begun by an older door
    -- has none and records null, as every judgement did before.
    array[
      'private.settle_autonomous_sourcing_judgement_batch(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)',
      $old$        cycle_record.role_brain_version_id, null, p_ai_run_id,$old$,
      $new$        cycle_record.role_brain_version_id,
        (run_record.input_manifest_json ->> 'learningsVersionId')::uuid,
        p_ai_run_id,$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    marker := patches[patch_index][2];
    select pg_catalog.pg_get_functiondef(
      patches[patch_index][1]::pg_catalog.regprocedure
    ) into strict definition;
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    execute pg_catalog.replace(definition, marker, patches[patch_index][3]);
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 7. Worker doors. Lock order: run, job run, AI run, learnings pointer.
-- ---------------------------------------------------------------------------

-- Queues a run for each Role that is due, at most a batch, in one transaction:
-- the outbox event, the job run, the run and one audit row. It first ends a run
-- still queued an hour after it was written as dispatch_lost, so a run whose
-- event nothing delivered does not keep its Role waiting, and it queues nothing
-- while no learning prompt is active. A Role is due when it has a current
-- decision newer than its learnings' watermark and either decision_batch_min of
-- them, or a latest ended cycle decided at least cycle_decided_percent that no
-- completed or failed run learned from. A Role with a run in flight, a run that
-- failed in the last six hours, a pause, an inactive Role or Company, no approved
-- current Role Brain, or no room under its monthly cap is skipped. Candidates are
-- taken under their settings row with skip locked, so two ticks never queue one
-- Role twice, and the one-active-run index is the last word.
create function private.enqueue_due_autonomous_sourcing_learning_runs(
  p_batch_size integer,
  p_correlation_id uuid
)
returns table (
  run_id uuid,
  outbox_event_id uuid,
  role_id uuid,
  trigger_kind text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  candidate record;
  lost record;
  queued_time timestamptz := pg_catalog.transaction_timestamp();
  reserve bigint := private.autonomous_sourcing_learning_reserve_micro_usd();
  effective_cap bigint;
  new_count integer;
  due_kind text;
  due_cycle_id uuid;
  share_shown integer;
  share_decided integer;
  created_run_id uuid;
  created_job_run_id uuid;
  created_outbox_id uuid;
  inserted boolean;
  violated_constraint text;
  queued_total integer := 0;
begin
  if p_batch_size is null or p_batch_size < 1 or p_batch_size > 100
    or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'The learning run batch is invalid.';
  end if;

  -- A queued run whose event was never delivered is not worth waiting for.
  for lost in
    select run_row.id, run_row.job_run_id
    from app.autonomous_sourcing_learning_runs as run_row
    where run_row.status = 'queued'
      and run_row.created_at <= queued_time - interval '1 hour'
    order by run_row.id
    for update of run_row skip locked
  loop
    perform 1 from app.job_runs as job_row
    where job_row.id = lost.job_run_id
    for update;
    perform private.finish_autonomous_sourcing_learning_run(
      lost.id, 'failed', 'dispatch_lost', 'failed');
  end loop;

  if not exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_learning'
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null) then
    return;
  end if;

  select * into policy_record from private.current_autonomous_sourcing_policy();

  for candidate in
    select setting_row.role_id, setting_row.monthly_cap_micro_usd,
      role_row.company_id
    from app.autonomous_sourcing_settings as setting_row
    join app.roles as role_row on role_row.id = setting_row.role_id
    join app.companies as company_row on company_row.id = role_row.company_id
    join app.role_brains as brain_row on brain_row.role_id = role_row.id
    where setting_row.enabled
      and setting_row.pause_reason is null
      and role_row.status = 'active'::app.role_status
      and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
      and not exists (
        select 1 from app.autonomous_sourcing_learning_runs as run_row
        where run_row.role_id = setting_row.role_id
          and run_row.status in ('queued', 'drafting'))
      and not exists (
        select 1 from app.autonomous_sourcing_learning_runs as run_row
        where run_row.role_id = setting_row.role_id
          and run_row.status = 'failed'
          and run_row.completed_at > queued_time - interval '6 hours')
    order by setting_row.role_id
    for update of setting_row skip locked
  loop
    exit when queued_total >= p_batch_size;

    new_count := private.autonomous_sourcing_learning_new_decision_count(
      candidate.role_id);
    if new_count < 1 then
      continue;
    end if;

    due_kind := null;
    due_cycle_id := null;
    if new_count >= policy_record.decision_batch_min then
      due_kind := 'decision_batch';
    else
      select cycle_row.id into due_cycle_id
      from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.role_id = candidate.role_id
        and cycle_row.status in ('completed', 'failed')
      order by cycle_row.cycle_number desc
      limit 1;
      if due_cycle_id is not null then
        select share_row.shown_count, share_row.decided_count
        into share_shown, share_decided
        from private.autonomous_sourcing_cycle_decided_share(due_cycle_id) as share_row;
        if share_shown > 0
          and share_decided * 100 >= policy_record.cycle_decided_percent * share_shown
          and not exists (
            select 1 from app.autonomous_sourcing_learning_runs as run_row
            where run_row.trigger_cycle_id = due_cycle_id
              and run_row.status in ('completed', 'failed')) then
          due_kind := 'cycle_decided';
        end if;
      end if;
    end if;
    if due_kind is null then
      continue;
    end if;

    effective_cap := coalesce(
      candidate.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
    if private.autonomous_sourcing_month_spend_micro_usd(candidate.role_id)
      + private.autonomous_sourcing_role_inflight_micro_usd(candidate.role_id)
      + reserve > effective_cap then
      continue;
    end if;

    created_run_id := pg_catalog.gen_random_uuid();
    created_job_run_id := pg_catalog.gen_random_uuid();
    created_outbox_id := pg_catalog.gen_random_uuid();
    inserted := false;
    begin
      -- The job run's outbox foreign key is not deferrable, so the event is
      -- written first.
      insert into app.outbox_events (
        id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id, causation_id
      ) values (
        created_outbox_id, 'autonomous_sourcing_learning_run', created_run_id,
        'provena/autonomous-sourcing-learnings.update.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'correlationId', p_correlation_id,
          'causationId', null,
          'outboxEventId', created_outbox_id,
          'companyId', candidate.company_id,
          'roleId', candidate.role_id,
          'candidacyId', null,
          'recordId', created_run_id),
        1,
        'autonomous-sourcing-learnings.update.requested.v1:' || created_run_id::text,
        p_correlation_id,
        null
      );
      insert into app.job_runs (
        id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id,
        workflow_outbox_event_id
      ) values (
        created_job_run_id, 'update-autonomous-sourcing-learnings-v1', 'bulk',
        'autonomous_sourcing_learning_run', created_run_id,
        'pending'::app.work_status, 1, created_run_id::text,
        pg_catalog.jsonb_build_object(
          'runId', created_run_id,
          'roleId', candidate.role_id,
          'companyId', candidate.company_id,
          'triggerKind', due_kind),
        p_correlation_id,
        created_outbox_id
      );
      insert into app.autonomous_sourcing_learning_runs (
        id, role_id, job_run_id, trigger_kind, trigger_cycle_id,
        new_decision_count, created_at, updated_at
      ) values (
        created_run_id, candidate.role_id, created_job_run_id, due_kind,
        due_cycle_id, new_count, queued_time, queued_time
      );
      inserted := true;
    exception when unique_violation then
      get stacked diagnostics violated_constraint = constraint_name;
      if violated_constraint
        is distinct from 'autonomous_sourcing_learning_runs_one_active_key' then
        raise;
      end if;
    end;

    if inserted then
      insert into app.audit_events (
        action, resource_type, resource_id, actor_kind, correlation_id, after_json,
        occurred_at
      ) values (
        'autonomous_sourcing.learning_run_requested',
        'autonomous_sourcing_learning_run', created_run_id,
        'system'::app.actor_kind, p_correlation_id,
        pg_catalog.jsonb_build_object(
          'roleId', candidate.role_id,
          'runId', created_run_id,
          'jobRunId', created_job_run_id,
          'triggerKind', due_kind,
          'triggerCycleId', due_cycle_id,
          'newDecisionCount', new_count),
        queued_time);
      queued_total := queued_total + 1;
      return query select created_run_id, created_outbox_id, candidate.role_id, due_kind;
    end if;
  end loop;
end
$function$;

-- Claim: take the lease for the run's job. A run that already ended, or whose job
-- did, is stale; a live lease is busy. A lapsed lease's attempt is settled as
-- interrupted and charged, never sent again, and a queued run starts.
create function private.claim_autonomous_sourcing_learning_run(p_run_id uuid)
returns table (
  outcome text,
  claim_token uuid,
  lease_expires_at timestamptz,
  attempt_count smallint
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  run_record app.autonomous_sourcing_learning_runs%rowtype;
  job_run_record app.job_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  claimed_time timestamptz := pg_catalog.transaction_timestamp();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
begin
  if p_run_id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::smallint;
    return;
  end if;
  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id
  for update;
  if run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::smallint;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = run_record.job_run_id
    and job_row.job_type = 'update-autonomous-sourcing-learnings-v1'
    and job_row.subject_type = 'autonomous_sourcing_learning_run'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::smallint;
    return;
  end if;

  if run_record.status in ('completed', 'superseded', 'failed')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::smallint;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > claimed_time
  then
    return query select 'busy'::text, null::uuid, job_run_record.lease_expires_at,
      run_record.attempt_count;
    return;
  end if;

  -- The previous claimant's lease lapsed: whatever it left in flight is not sent
  -- again.
  perform private.interrupt_autonomous_sourcing_learning_run(run_record.id);

  if run_record.status = 'queued' then
    update app.autonomous_sourcing_learning_runs as run_row set
      status = 'drafting',
      started_at = claimed_time,
      lock_version = run_row.lock_version + 1,
      updated_at = claimed_time
    where run_row.id = run_record.id;
  end if;
  update app.job_runs as job_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_row.execution_attempt_count + 1,
    started_at = coalesce(job_row.started_at, claimed_time),
    heartbeat_at = claimed_time
  where job_row.id = job_run_record.id;

  return query select 'claimed'::text, new_claim_token, new_lease_expires_at,
    run_record.attempt_count;
end
$function$;

-- Begin an attempt: the one door between the claim and the paid agent call. The
-- first attempt pins the learnings version and lock the run starts from, the
-- approved Role Brain, the policy and the prompt, and saves the decisions the
-- agent will read, newest first, at most the policy's limit, before anything is
-- sent. Every attempt writes its AI run as processing before the call, so a retry
-- never sends the Role twice, and returns the stored prompt and the bounded text
-- the run pinned. A refusal writes nothing, and a run that made two attempts
-- makes no third. Notes are returned whole and masked by the caller before it
-- cuts them; no profile, name, title or judge reason is read.
create function private.begin_autonomous_sourcing_learning_attempt(
  p_run_id uuid,
  p_claim_token uuid
)
returns table (
  outcome text,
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
  run_record app.autonomous_sourcing_learning_runs%rowtype;
  job_run_record app.job_runs%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  pointer_record app.autonomous_sourcing_learnings%rowtype;
  reserve bigint := private.autonomous_sourcing_learning_reserve_micro_usd();
  effective_cap bigint;
  next_attempt integer;
  created_run_id uuid := pg_catalog.gen_random_uuid();
  begun_time timestamptz := pg_catalog.transaction_timestamp();
  any_decision boolean;
  sent_count integer;
  role_brain_json jsonb;
  lines_json jsonb;
  dismissed_json jsonb;
  decisions_json jsonb;
  human_total integer;
  item_limit constant integer := 1256;
begin
  if p_run_id is null or p_claim_token is null then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id
  for update;
  if run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = run_record.job_run_id
  for update;

  if run_record.status <> 'drafting'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= begun_time
  then
    return query select 'stale'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  if run_record.attempt_count >= 2 then
    return query select 'attempts_exhausted'::text, null::uuid, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  -- An attempt still open under a live claim has not settled, so none begins.
  if run_record.current_ai_run_id is not null
    and private.ai_run_is_open(run_record.current_ai_run_id) then
    return query select 'stale'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = run_record.role_id;
  if settings_record.role_id is null
    or not settings_record.enabled
    or settings_record.pause_reason is not null then
    return query select 'not_enabled'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = run_record.role_id;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'role_inactive'::text, null::uuid, null::integer, null::uuid,
      null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = run_record.role_id;
  if brain_record.id is null
    or brain_record.current_version_id is null
    or brain_record.latest_approved_version_id
      is distinct from brain_record.current_version_id then
    return query select 'role_brain_not_approved'::text, null::uuid, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  -- The first attempt reads the active prompt and the current policy; the second
  -- keeps what the first pinned.
  if run_record.prompt_version_id is null then
    select prompt_row.* into prompt_record
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_learning'
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null;
    select * into policy_record from private.current_autonomous_sourcing_policy();
  else
    select prompt_row.* into prompt_record
    from app.ai_prompt_versions as prompt_row
    where prompt_row.id = run_record.prompt_version_id
      and prompt_row.retired_at is null;
    select policy_row.* into policy_record
    from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.id = run_record.policy_version_id;
  end if;
  if prompt_record.id is null then
    return query select 'prompt_unavailable'::text, null::uuid, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  if private.autonomous_sourcing_month_spend_micro_usd(run_record.role_id)
    + private.autonomous_sourcing_role_inflight_micro_usd(run_record.role_id)
    + reserve > effective_cap then
    return query select 'monthly_cap_reached'::text, null::uuid, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  if run_record.base_lock_version is null then
    select exists (
      select 1
      from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.role_id = run_record.role_id
        and not exists (
          select 1 from app.autonomous_sourcing_review_decisions as later_row
          where later_row.supersedes_decision_id = decision_row.id)
    ) into any_decision;
    if not any_decision then
      return query select 'no_decisions'::text, null::uuid, null::integer, null::uuid,
        null::text, null::text, null::jsonb, null::text, null::jsonb;
      return;
    end if;

    -- The pointer is read without its lock: a version and a lock version are one
    -- row, so they are a consistent pair, and completion compares both again
    -- under the lock.
    select pointer_row.* into pointer_record
    from app.autonomous_sourcing_learnings as pointer_row
    where pointer_row.role_id = run_record.role_id;

    insert into app.autonomous_sourcing_learning_run_decisions (
      run_id, role_id, ref_number, decision_id, decision, judge_verdict, kind,
      decided_at
    )
    select run_record.id, run_record.role_id,
      (pg_catalog.row_number() over (
        order by picked.decided_at desc, picked.id desc))::smallint,
      picked.id, picked.decision, picked.judge_verdict,
      private.autonomous_sourcing_learning_example_kind(
        picked.decision, picked.judge_verdict),
      picked.decided_at
    from (
      select decision_row.id, decision_row.decision, decision_row.judge_verdict,
        decision_row.decided_at
      from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.role_id = run_record.role_id
        and not exists (
          select 1 from app.autonomous_sourcing_review_decisions as later_row
          where later_row.supersedes_decision_id = decision_row.id)
      order by decision_row.decided_at desc, decision_row.id desc
      limit policy_record.learning_decisions_max
    ) as picked;
    get diagnostics sent_count = row_count;

    update app.autonomous_sourcing_learning_runs as run_row set
      base_version_id = pointer_record.current_version_id,
      base_lock_version = coalesce(pointer_record.lock_version, 0),
      role_brain_version_id = brain_record.latest_approved_version_id,
      policy_version_id = policy_record.id,
      prompt_version_id = prompt_record.id,
      decisions_sent = sent_count
    where run_row.id = run_record.id;
  end if;

  next_attempt := run_record.attempt_count + 1;
  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id;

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
    where item_row.role_brain_version_id = run_record.role_brain_version_id
      and item_row.section in (
        'anti_pattern', 'location_rule', 'must_have', 'nice_to_have', 'seniority',
        'target_background')
      and pg_catalog.btrim(item_row.display_text) <> ''
  ) as picked
  where picked.item_position <= 20;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'number', line_row.ordinal + 1,
      'origin', line_row.origin_kind,
      'text', line_row.display_text)
    order by line_row.ordinal), '[]'::jsonb),
    pg_catalog.count(*) filter (where line_row.origin_kind = 'human')
  into lines_json, human_total
  from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = run_record.base_version_id
    and line_row.role_id = run_record.role_id;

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
      where dismissal_row.role_id = run_record.role_id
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
  from app.autonomous_sourcing_learning_run_decisions as snapshot_row
  join app.autonomous_sourcing_review_decisions as decision_row
    on decision_row.id = snapshot_row.decision_id
    and decision_row.role_id = snapshot_row.role_id
  left join app.autonomous_sourcing_results as result_row
    on result_row.id = decision_row.result_id
  left join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = result_row.target_company_id
    and target_row.role_id = snapshot_row.role_id
  where snapshot_row.run_id = run_record.id;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, started_at
  ) values (
    created_run_id, 'autonomous_sourcing_learning', prompt_record.id,
    prompt_record.provider, prompt_record.model_default,
    'processing'::app.work_status,
    'autonomous-sourcing-learning:' || run_record.id::text || ':' || next_attempt::text,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'runId', run_record.id,
      'roleId', run_record.role_id,
      'attemptNumber', next_attempt,
      'baseLearningsVersionId', run_record.base_version_id,
      'roleBrainVersionId', run_record.role_brain_version_id,
      'policyVersionId', run_record.policy_version_id,
      'promptVersionId', prompt_record.id,
      'decisionsSent', run_record.decisions_sent),
    begun_time
  );
  update app.autonomous_sourcing_learning_runs as run_row set
    attempt_count = next_attempt,
    current_ai_run_id = created_run_id,
    lock_version = run_row.lock_version + 1,
    updated_at = begun_time
  where run_row.id = run_record.id;

  return query select 'admitted'::text, created_run_id, next_attempt, prompt_record.id,
    prompt_record.model_default, prompt_record.prompt_template,
    prompt_record.output_schema_json, prompt_record.reasoning_effort,
    pg_catalog.jsonb_build_object(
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

-- Record: settle an attempt that returned no usable answer, and its cost. The
-- provider was paid whatever the answer was, so no claim is checked and a stopped
-- or taken-over attempt keeps its result. An invalid answer is charged and, when
-- the run has made one attempt, sends the job back to pending for the second; a
-- second invalid answer, and every provider failure, ends the run.
create function private.record_autonomous_sourcing_learning_attempt(
  p_run_id uuid,
  p_ai_run_id uuid,
  p_outcome text,
  p_error_code text,
  p_input_token_count integer,
  p_output_token_count integer,
  p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text
)
returns table (outcome text, error_code text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  run_record app.autonomous_sourcing_learning_runs%rowtype;
  job_run_record app.job_runs%rowtype;
  ai_run_record app.ai_runs%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  was_open boolean;
  charged bigint;
  failure_code text;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  if p_run_id is null or p_ai_run_id is null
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

  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id
  for update;
  if run_record.id is null or run_record.current_ai_run_id is distinct from p_ai_run_id then
    return query select 'not_found'::text, null::text;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = run_record.job_run_id
  for update;
  select ai_row.* into ai_run_record
  from app.ai_runs as ai_row
  where ai_row.id = p_ai_run_id
    and ai_row.capability = 'autonomous_sourcing_learning'
  for update;
  if ai_run_record.id is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;

  -- An attempt that already settled, here or by an interrupt, is not charged or
  -- written again.
  if ai_run_record.status not in ('pending'::app.work_status, 'processing'::app.work_status)
  then
    return query select 'replayed'::text, null::text;
    return;
  end if;
  if run_record.status <> 'drafting' then
    return query select 'stale'::text, null::text;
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
  update app.autonomous_sourcing_learning_runs as run_row set
    ai_cost_micro_usd = least(run_row.ai_cost_micro_usd + charged, 1000000000),
    lock_version = run_row.lock_version + 1,
    updated_at = settled_time
  where run_row.id = run_record.id;

  if p_outcome = 'output_invalid' and run_record.attempt_count < 2 then
    update app.job_runs as job_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = settled_time
    where job_row.id = job_run_record.id;
    return query select 'retry'::text, null::text;
    return;
  end if;

  perform private.finish_autonomous_sourcing_learning_run(
    run_record.id, 'failed',
    case p_outcome when 'output_invalid' then 'output_invalid' else p_error_code end,
    'failed');
  return query select 'failed'::text,
    case p_outcome when 'output_invalid' then 'output_invalid' else p_error_code end;
end
$function$;

-- Complete: settle the attempt's cost, then write the version, or say why not.
-- The cost is settled whatever the claim is, because the provider was paid; the
-- version needs the claim. A closed AI run answers replayed and a lost claim
-- answers stale. The answer is then checked against the run itself, from rows
-- that cannot change: every line cites at least three distinct decisions the run
-- read, all with one outcome; a line rewrites only an agent line of the base
-- version, once; the lines, with a Member's, fit the limit and repeat none;
-- the examples are decisions the run read, once each, within the limit, and cover
-- every kind of decision it read as far as the limit allows. Any violation ends
-- the run as completion_refused and writes no version. Only then is the learnings
-- pointer locked: when a Member's save moved it since the run began, the answer is
-- discarded as superseded and the Member's version stands. Otherwise one agent
-- version is written: the base's Member lines first, verbatim, with their keys,
-- authors and citations, then the agent's lines in its order, and the pointer
-- moves one lock version. The application screens lines for protected attributes
-- and personal data before it calls; the database cannot run that screen and
-- trusts the counts it reports.
create function private.complete_autonomous_sourcing_learning_run(
  p_run_id uuid,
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
  version_id uuid,
  human_lines_kept integer,
  lines_written integer,
  examples_written integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  run_record app.autonomous_sourcing_learning_runs%rowtype;
  job_run_record app.job_runs%rowtype;
  ai_run_record app.ai_runs%rowtype;
  pointer_record app.autonomous_sourcing_learnings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  base_record app.autonomous_sourcing_learning_lines%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  claim_held boolean;
  was_open boolean;
  charged bigint;
  refused boolean := false;
  entry jsonb;
  item jsonb;
  entry_text text;
  entry_based integer;
  decision_numbers integer[];
  known_total integer;
  outcome_total integer;
  used_based integer[] := '{}'::integer[];
  agent_texts text[] := '{}'::text[];
  human_texts text[];
  human_total integer;
  agent_total integer;
  example_numbers integer[] := '{}'::integer[];
  example_total integer;
  kinds_present integer;
  kinds_covered integer;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_version_number integer;
  new_line_id uuid;
  new_ordinal integer := 0;
  new_lock bigint;
  watermark_id uuid;
  watermark_at timestamptz;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  if p_run_id is null or p_claim_token is null or p_ai_run_id is null
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or not private.autonomous_sourcing_learning_answer_is_valid(p_answer_json)
    or not private.autonomous_sourcing_learning_counts_are_valid(p_counts_json)
  then
    return query select 'invalid_request'::text, null::uuid, null::integer,
      null::integer, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id
  for update;
  if run_record.id is null or run_record.current_ai_run_id is distinct from p_ai_run_id then
    return query select 'not_found'::text, null::uuid, null::integer, null::integer,
      null::integer;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = run_record.job_run_id
  for update;
  select ai_row.* into ai_run_record
  from app.ai_runs as ai_row
  where ai_row.id = p_ai_run_id
    and ai_row.capability = 'autonomous_sourcing_learning'
  for update;
  if ai_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::integer, null::integer,
      null::integer;
    return;
  end if;

  -- An attempt that already settled, here or by an interrupt, is not charged or
  -- written again.
  if ai_run_record.status not in ('pending'::app.work_status, 'processing'::app.work_status)
  then
    return query select 'replayed'::text, run_record.result_version_id, null::integer,
      null::integer, null::integer;
    return;
  end if;

  was_open := private.ai_run_is_open(p_ai_run_id);
  charged := case
    when p_ai_cost_calculation_status = 'calculated' then p_ai_cost_micro_usd
    else private.autonomous_sourcing_learning_reserve_micro_usd() end;
  claim_held := run_record.status = 'drafting'
    and job_run_record.status = 'processing'
    and job_run_record.claim_token is not distinct from p_claim_token
    and job_run_record.lease_expires_at is not null
    and job_run_record.lease_expires_at > settled_time;

  if not claim_held then
    -- The paid call is settled and charged, the answer is not kept, and the run
    -- is left for the claim that holds it.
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
    update app.autonomous_sourcing_learning_runs as run_row set
      ai_cost_micro_usd = least(run_row.ai_cost_micro_usd + charged, 1000000000),
      lock_version = run_row.lock_version + 1,
      updated_at = settled_time
    where run_row.id = run_record.id;
    return query select 'stale'::text, null::uuid, null::integer, null::integer,
      null::integer;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = run_record.policy_version_id;

  select pg_catalog.count(*)::integer into human_total
  from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = run_record.base_version_id
    and line_row.role_id = run_record.role_id
    and line_row.origin_kind = 'human';
  select coalesce(pg_catalog.array_agg(pg_catalog.lower(line_row.display_text)), '{}'::text[])
  into human_texts
  from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = run_record.base_version_id
    and line_row.role_id = run_record.role_id
    and line_row.origin_kind = 'human';

  -- The lines, each against the run's own decisions and the base version.
  for entry in select value from pg_catalog.jsonb_array_elements(p_answer_json -> 'lines') loop
    entry_text := entry ->> 'text';
    select coalesce(pg_catalog.array_agg(number_row.number_value::integer), '{}'::integer[])
    into decision_numbers
    from pg_catalog.jsonb_array_elements_text(entry -> 'decisions')
      as number_row(number_value);
    select pg_catalog.count(*)::integer,
      pg_catalog.count(distinct snapshot_row.decision)::integer
    into known_total, outcome_total
    from app.autonomous_sourcing_learning_run_decisions as snapshot_row
    where snapshot_row.run_id = run_record.id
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
      entry_based := (entry ->> 'basedOnLine')::integer;
      if entry_based = any (used_based) or not exists (
        select 1 from app.autonomous_sourcing_learning_lines as line_row
        where line_row.learnings_version_id = run_record.base_version_id
          and line_row.role_id = run_record.role_id
          and line_row.ordinal = entry_based - 1
          and line_row.origin_kind = 'agent') then
        refused := true;
      end if;
      used_based := pg_catalog.array_append(used_based, entry_based);
    end if;
    if pg_catalog.lower(entry_text) = any (agent_texts)
      or pg_catalog.lower(entry_text) = any (human_texts) then
      refused := true;
    end if;
    agent_texts := pg_catalog.array_append(agent_texts, pg_catalog.lower(entry_text));
  end loop;
  agent_total := pg_catalog.jsonb_array_length(p_answer_json -> 'lines');
  if human_total + agent_total > policy_record.learning_lines_max then
    refused := true;
  end if;

  -- The examples: decisions the run read, once each, within the limit, covering
  -- each kind it read as far as the limit allows.
  for item in select value from pg_catalog.jsonb_array_elements(p_answer_json -> 'examples') loop
    example_numbers := pg_catalog.array_append(example_numbers, (item #>> '{}')::integer);
  end loop;
  example_total := pg_catalog.cardinality(example_numbers);
  if example_total > policy_record.learning_examples_max
    or (select pg_catalog.count(distinct picked.number_value)
      from pg_catalog.unnest(example_numbers) as picked(number_value)) <> example_total
    or (select pg_catalog.count(*)
      from app.autonomous_sourcing_learning_run_decisions as snapshot_row
      where snapshot_row.run_id = run_record.id
        and snapshot_row.ref_number = any (example_numbers)) <> example_total then
    refused := true;
  end if;
  select pg_catalog.count(distinct snapshot_row.kind)::integer into kinds_present
  from app.autonomous_sourcing_learning_run_decisions as snapshot_row
  where snapshot_row.run_id = run_record.id;
  select pg_catalog.count(distinct snapshot_row.kind)::integer into kinds_covered
  from app.autonomous_sourcing_learning_run_decisions as snapshot_row
  where snapshot_row.run_id = run_record.id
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
    update app.autonomous_sourcing_learning_runs as run_row set
      ai_cost_micro_usd = least(run_row.ai_cost_micro_usd + charged, 1000000000)
    where run_row.id = run_record.id;
    perform private.finish_autonomous_sourcing_learning_run(
      run_record.id, 'failed', 'completion_refused', 'failed');
    return query select 'completion_refused'::text, null::uuid, null::integer,
      null::integer, null::integer;
    return;
  end if;

  -- The pointer is the one lock a Member's save and this completion share. A Role
  -- with no learnings gets its pointer here, and only here, once the answer
  -- stands.
  insert into app.autonomous_sourcing_learnings (role_id)
  values (run_record.role_id)
  on conflict (role_id) do nothing;
  select pointer_row.* into pointer_record
  from app.autonomous_sourcing_learnings as pointer_row
  where pointer_row.role_id = run_record.role_id
  for update;

  if pointer_record.current_version_id is distinct from run_record.base_version_id
    or pointer_record.lock_version <> run_record.base_lock_version then
    update app.ai_runs as ai_row set
      status = 'cancelled'::app.work_status,
      error_code = 'stale_superseded',
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      completed_at = settled_time
    where ai_row.id = p_ai_run_id;
    perform private.record_ai_run_cost(
      p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
    update app.autonomous_sourcing_learning_runs as run_row set
      ai_cost_micro_usd = least(run_row.ai_cost_micro_usd + charged, 1000000000)
    where run_row.id = run_record.id;
    perform private.finish_autonomous_sourcing_learning_run(
      run_record.id, 'superseded', null, 'cancelled');
    return query select 'superseded'::text, null::uuid, null::integer, null::integer,
      null::integer;
    return;
  end if;

  select snapshot_row.decided_at, snapshot_row.decision_id
  into watermark_at, watermark_id
  from app.autonomous_sourcing_learning_run_decisions as snapshot_row
  where snapshot_row.run_id = run_record.id
  order by snapshot_row.decided_at desc, snapshot_row.decision_id desc
  limit 1;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into new_version_number
  from app.autonomous_sourcing_learning_versions as version_row
  where version_row.role_id = run_record.role_id;

  insert into app.autonomous_sourcing_learning_versions (
    id, role_id, version_number, parent_version_id, source, policy_version_id,
    role_brain_version_id, ai_run_id, decisions_through_id, decisions_through_at,
    line_count, created_at
  ) values (
    new_version_id, run_record.role_id, new_version_number,
    run_record.base_version_id, 'agent', run_record.policy_version_id,
    run_record.role_brain_version_id, p_ai_run_id, watermark_id, watermark_at,
    human_total + agent_total, settled_time
  );

  -- A Member's lines first, in the order the Member left them, and byte for byte.
  for base_record in
    select line_row.*
    from app.autonomous_sourcing_learning_lines as line_row
    where line_row.learnings_version_id = run_record.base_version_id
      and line_row.role_id = run_record.role_id
      and line_row.origin_kind = 'human'
    order by line_row.ordinal
  loop
    new_line_id := pg_catalog.gen_random_uuid();
    insert into app.autonomous_sourcing_learning_lines (
      id, role_id, learnings_version_id, ordinal, stable_key, display_text,
      origin_kind, edited_from_line_id, created_by_member_id
    ) values (
      new_line_id, run_record.role_id, new_version_id, new_ordinal,
      base_record.stable_key, base_record.display_text, base_record.origin_kind,
      base_record.edited_from_line_id, base_record.created_by_member_id
    );
    insert into app.autonomous_sourcing_learning_line_decisions (
      line_id, role_id, decision_id
    )
    select new_line_id, run_record.role_id, link_row.decision_id
    from app.autonomous_sourcing_learning_line_decisions as link_row
    where link_row.line_id = base_record.id and link_row.role_id = run_record.role_id;
    new_ordinal := new_ordinal + 1;
  end loop;

  -- Then the agent's lines, in its order. A line that rewrites one of the base
  -- version's agent lines is still that learning.
  for entry in select value from pg_catalog.jsonb_array_elements(p_answer_json -> 'lines') loop
    new_line_id := pg_catalog.gen_random_uuid();
    entry_text := entry ->> 'text';
    base_record := null;
    if pg_catalog.jsonb_typeof(entry -> 'basedOnLine') = 'number' then
      select line_row.* into base_record
      from app.autonomous_sourcing_learning_lines as line_row
      where line_row.learnings_version_id = run_record.base_version_id
        and line_row.role_id = run_record.role_id
        and line_row.ordinal = (entry ->> 'basedOnLine')::integer - 1;
    end if;
    insert into app.autonomous_sourcing_learning_lines (
      id, role_id, learnings_version_id, ordinal, stable_key, display_text,
      origin_kind, edited_from_line_id, created_by_member_id
    ) values (
      new_line_id, run_record.role_id, new_version_id, new_ordinal,
      case when base_record.id is null then 'agent:' || new_line_id::text
        else base_record.stable_key end,
      entry_text, 'agent',
      case when base_record.id is null then null
        when base_record.display_text = entry_text then base_record.edited_from_line_id
        else base_record.id end,
      null
    );
    insert into app.autonomous_sourcing_learning_line_decisions (
      line_id, role_id, decision_id
    )
    select new_line_id, run_record.role_id, snapshot_row.decision_id
    from pg_catalog.jsonb_array_elements_text(entry -> 'decisions')
      as number_row(number_value)
    join app.autonomous_sourcing_learning_run_decisions as snapshot_row
      on snapshot_row.run_id = run_record.id
      and snapshot_row.ref_number = number_row.number_value::integer;
    new_ordinal := new_ordinal + 1;
  end loop;

  insert into app.autonomous_sourcing_learning_examples (
    role_id, learnings_version_id, decision_id, kind, ordinal
  )
  select run_record.role_id, new_version_id, snapshot_row.decision_id,
    snapshot_row.kind, (example_row.example_position - 1)::smallint
  from pg_catalog.unnest(example_numbers) with ordinality
    as example_row(number_value, example_position)
  join app.autonomous_sourcing_learning_run_decisions as snapshot_row
    on snapshot_row.run_id = run_record.id
    and snapshot_row.ref_number = example_row.number_value;

  update app.autonomous_sourcing_learnings as pointer_row set
    current_version_id = new_version_id,
    lock_version = pointer_row.lock_version + 1,
    updated_at = settled_time
  where pointer_row.role_id = run_record.role_id
  returning pointer_row.lock_version into new_lock;

  update app.ai_runs as ai_row set
    status = 'succeeded'::app.work_status,
    output_json = p_answer_json,
    output_schema_version = 1,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    completed_at = settled_time
  where ai_row.id = p_ai_run_id;
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);

  update app.autonomous_sourcing_learning_runs as run_row set
    status = 'completed',
    result_version_id = new_version_id,
    ai_cost_micro_usd = least(run_row.ai_cost_micro_usd + charged, 1000000000),
    human_lines_kept = human_total,
    lines_written = agent_total,
    examples_written = example_total,
    examples_filled = (p_counts_json ->> 'examplesFilled')::integer,
    dropped_uncited = (p_counts_json ->> 'droppedUncited')::integer,
    dropped_mixed_outcome = (p_counts_json ->> 'droppedMixedOutcome')::integer,
    dropped_protected = (p_counts_json ->> 'droppedProtected')::integer,
    dropped_personal_data = (p_counts_json ->> 'droppedPersonalData')::integer,
    dropped_duplicate = (p_counts_json ->> 'droppedDuplicate')::integer,
    dropped_dismissed = (p_counts_json ->> 'droppedDismissed')::integer,
    dropped_over_limit = (p_counts_json ->> 'droppedOverLimit')::integer,
    completed_at = settled_time,
    lock_version = run_row.lock_version + 1,
    updated_at = settled_time
  where run_row.id = run_record.id;

  update app.job_runs as job_row set
    status = 'succeeded'::app.work_status,
    error_code = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'status', 'completed',
      'versionId', new_version_id,
      'humanLinesKept', human_total,
      'linesWritten', agent_total,
      'examplesWritten', example_total),
    completed_at = settled_time,
    heartbeat_at = settled_time,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = job_run_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json,
    occurred_at
  ) values (
    'autonomous_sourcing.learnings_updated',
    'autonomous_sourcing_learning_version', new_version_id,
    'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', run_record.role_id,
      'runId', run_record.id,
      'versionId', new_version_id,
      'versionNumber', new_version_number,
      'parentVersionId', run_record.base_version_id,
      'lockVersion', new_lock,
      'decisionsSent', run_record.decisions_sent,
      'humanLinesKept', human_total,
      'linesWritten', agent_total,
      'examplesWritten', example_total,
      'counts', p_counts_json),
    settled_time);

  return query select 'completed'::text, new_version_id, human_total, agent_total,
    example_total;
end
$function$;

-- Fail: ends a run the worker cannot continue, with a closed reason, for the
-- refusals the begin door gives and for a run whose attempts a crash used up. The
-- claim is fenced, so a stale caller changes nothing.
create function private.fail_autonomous_sourcing_learning_run(
  p_run_id uuid,
  p_claim_token uuid,
  p_error_code text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.autonomous_sourcing_learning_runs%rowtype;
  job_run_record app.job_runs%rowtype;
begin
  if p_run_id is null or p_claim_token is null or p_error_code is null
    or p_error_code not in (
      'not_enabled', 'role_inactive', 'role_brain_not_approved', 'prompt_unavailable',
      'monthly_cap_reached', 'no_decisions', 'attempt_interrupted')
  then
    return query select 'invalid_request'::text;
    return;
  end if;
  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id
  for update;
  if run_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = run_record.job_run_id
  for update;

  if run_record.status = 'failed' then
    return query select 'replayed'::text;
    return;
  end if;
  if run_record.status in ('completed', 'superseded')
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  perform private.finish_autonomous_sourcing_learning_run(
    run_record.id, 'failed', p_error_code, 'failed');
  return query select 'failed'::text;
end
$function$;

-- The retries-exhausted state. A live lease is waited out, so a claimant that
-- finishes wins and an abandoned final claim becomes visible as retries
-- exhausted. What a crash left in flight is settled first and charged. The
-- learnings pointer is untouched, so the next cycle pins the version already in
-- force.
create function private.dead_letter_autonomous_sourcing_learning_run(p_run_id uuid)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.autonomous_sourcing_learning_runs%rowtype;
  job_run_record app.job_runs%rowtype;
begin
  if p_run_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select run_row.* into run_record
  from app.autonomous_sourcing_learning_runs as run_row
  where run_row.id = p_run_id
  for update;
  if run_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = run_record.job_run_id
  for update;

  if run_record.status in ('completed', 'superseded', 'failed')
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

  perform private.finish_autonomous_sourcing_learning_run(
    run_record.id, 'failed', 'workflow_retries_exhausted', 'dead_lettered');
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- The judge's begin door, reading the learnings its cycle pinned. It calls the
-- first version and answers exactly what it answered unless the batch was
-- admitted. When it was, it stamps the cycle's learnings version into the new AI
-- run's manifest, in the same transaction, so the settle door records it on every
-- judgement, and returns that version's lines in order and its examples: the
-- decision, what the judge had said and the Member's quick picks, never a note and
-- never a profile. The first version stays for a worker that calls it, and writes
-- no version.
create function private.begin_autonomous_sourcing_judgement_batch_v2(
  p_cycle_id uuid,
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
  rows_json jsonb,
  learnings_version_id uuid,
  learnings_json jsonb,
  examples_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  begun record;
  pinned_version_id uuid;
  pinned_role_id uuid;
  lines_value jsonb;
  examples_value jsonb;
begin
  select first_row.* into begun
  from private.begin_autonomous_sourcing_judgement_batch(
    p_cycle_id, p_claim_token, p_batch_id) as first_row;

  if begun.outcome is distinct from 'admitted' then
    return query select begun.outcome, begun.batch_claim_token, begun.ai_run_id,
      begun.attempt_number, begun.prompt_version_id, begun.model,
      begun.prompt_template, begun.output_schema_json, begun.reasoning_effort,
      begun.projection_version, begun.role_brain_json, begun.rows_json,
      null::uuid, null::jsonb, null::jsonb;
    return;
  end if;

  -- The first version holds the cycle, so its pin cannot move under this read.
  select cycle_row.learnings_version_id, cycle_row.role_id
  into pinned_version_id, pinned_role_id
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id;

  update app.ai_runs as ai_row set
    input_manifest_json = ai_row.input_manifest_json
      || pg_catalog.jsonb_build_object('learningsVersionId', pinned_version_id)
  where ai_row.id = begun.ai_run_id;

  select coalesce(pg_catalog.jsonb_agg(line_row.display_text order by line_row.ordinal),
    '[]'::jsonb)
  into lines_value
  from app.autonomous_sourcing_learning_lines as line_row
  where line_row.learnings_version_id = pinned_version_id
    and line_row.role_id = pinned_role_id;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'kind', example_row.kind,
      'outcome', decision_row.decision,
      'judgeVerdict', decision_row.judge_verdict,
      'quickPicks', pg_catalog.to_jsonb(decision_row.quick_picks))
    order by example_row.ordinal), '[]'::jsonb)
  into examples_value
  from app.autonomous_sourcing_learning_examples as example_row
  join app.autonomous_sourcing_review_decisions as decision_row
    on decision_row.id = example_row.decision_id
    and decision_row.role_id = example_row.role_id
  where example_row.learnings_version_id = pinned_version_id
    and example_row.role_id = pinned_role_id;

  return query select begun.outcome, begun.batch_claim_token, begun.ai_run_id,
    begun.attempt_number, begun.prompt_version_id, begun.model,
    begun.prompt_template, begun.output_schema_json, begun.reasoning_effort,
    begun.projection_version, begun.role_brain_json, begun.rows_json,
    pinned_version_id, lines_value, examples_value;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Comments
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_learning_reserve_micro_usd() is
  'PRO-647. What one learning agent attempt holds against the Role''s monthly cap until its cost is known, and is charged when the cost is unknown or lost to a crash: 250000 millionths of a US dollar. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_learning_example_kind(text, text) is
  'PRO-647. The example kind a decision belongs to: overrule for an approval of a judge no or a rejection of a judge strong, else reject or approval. The domain holds the same rule. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_current_learnings_version(uuid) is
  'PRO-647. The Role''s learnings version in force, or null. A cycle pins it when it opens. Reads without a lock. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_learning_new_decision_count(uuid) is
  'PRO-647. How many of a Role''s current decisions are newer than the watermark of the learnings in force, every one when there is none. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_cycle_decided_share(uuid) is
  'PRO-647. The results a cycle showed to Members (judged strong or maybe, or no and drawn into the reject sample) and how many have a decision. The learning cron and the sweep that starts the next cycle read the same share. Helper, granted to no runtime.';
comment on function private.interrupt_autonomous_sourcing_learning_run(uuid) is
  'PRO-647. Settles the run''s attempt a crash left processing as failed with workflow_interrupted and charges the reserve. The caller holds the run. Helper, granted to no runtime.';
comment on function private.finish_autonomous_sourcing_learning_run(uuid, text, text, text) is
  'PRO-647. Ends a run that wrote no version, failed or superseded, and its job run, after settling anything a crash left in flight; writes one audit row. The caller holds the run and its job run. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_learning_answer_is_valid(jsonb) is
  'PRO-647. True only for an answer of exactly the shape the completion door reads. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_learning_counts_are_valid(jsonb) is
  'PRO-647. True only for the eight counts the application reports, each a whole number from 0 to 100000. Helper, granted to no runtime.';
comment on function private.enqueue_due_autonomous_sourcing_learning_runs(integer, uuid) is
  'PRO-647. Worker only. Ends a run still queued an hour after it was written as dispatch_lost, then queues a run, its job run, its outbox event and an audit row for each Role that is due, at most the batch, in one transaction; queues nothing while no learning prompt is active. A Role is due with a current decision newer than its learnings'' watermark and either decision_batch_min of them or a latest ended cycle decided at least cycle_decided_percent that no completed or failed run learned from. Skips a Role with a run in flight, a failure in the last six hours, a pause, an inactive Role or Company, no approved current Role Brain, or no room under its monthly cap. Raises 22023 for a bad batch.';
comment on function private.claim_autonomous_sourcing_learning_run(uuid) is
  'PRO-647. Worker only. Takes the lease for a run''s job, 660 seconds. Outcomes: claimed with the attempts made so far, busy while a lease is live, stale for a run or job that ended, not_found. A lapsed lease''s open attempt is settled as interrupted and charged.';
comment on function private.begin_autonomous_sourcing_learning_attempt(uuid, uuid) is
  'PRO-647. Worker only. The one door between the claim and the paid agent call. The first attempt pins the learnings version and lock, the Role Brain, the policy and the prompt and saves the decisions the agent will read; every attempt writes its AI run as processing and returns the stored prompt and the bounded context. Outcomes: admitted, not_enabled, role_inactive, role_brain_not_approved, prompt_unavailable, monthly_cap_reached, no_decisions, attempts_exhausted, stale, invalid_request, not_found. A refusal writes nothing.';
comment on function private.record_autonomous_sourcing_learning_attempt(uuid, uuid, text, text, integer, integer, bigint, text) is
  'PRO-647. Worker only. Settles an attempt that returned no usable answer and its cost, with no claim check. Outcomes: retry (an invalid answer, first attempt: the job is pending again), failed (a second invalid answer or a provider failure: the run is failed), replayed, stale, invalid_request, not_found. Raises 22023 for an invalid cost.';
comment on function private.complete_autonomous_sourcing_learning_run(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text) is
  'PRO-647. Worker only. Settles the attempt''s cost, then writes one agent learnings version, or says why not. Outcomes: completed, superseded (a Member''s save moved the learnings first: nothing is written, the cost is kept), completion_refused (the answer broke a rule the database re-checks: the run is failed), replayed, stale (the claim is lost: the cost is settled, nothing is written), invalid_request, not_found. Raises 22023 for an invalid cost.';
comment on function private.fail_autonomous_sourcing_learning_run(uuid, uuid, text) is
  'PRO-647. Worker only. Ends a claimed run with a closed reason. Outcomes: failed, replayed, stale, invalid_request, not_found.';
comment on function private.dead_letter_autonomous_sourcing_learning_run(uuid) is
  'PRO-647. Worker only. The retries-exhausted state: ends the run as failed with workflow_retries_exhausted once its lease lapsed. Outcomes: dead_lettered, busy with the lease end, replayed, not_found.';
comment on function private.begin_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid) is
  'PRO-647. Worker only. begin_autonomous_sourcing_judgement_batch, plus the learnings version the cycle pinned, its lines in order and its examples without a note or a profile; when the batch is admitted it stamps that version into the AI run''s manifest. Any other outcome is the first door''s, with nulls.';

-- ---------------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function private.autonomous_sourcing_learning_reserve_micro_usd()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_learning_example_kind(text, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_current_learnings_version(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_learning_new_decision_count(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_cycle_decided_share(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.interrupt_autonomous_sourcing_learning_run(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.finish_autonomous_sourcing_learning_run(uuid, text, text, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_learning_answer_is_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_learning_counts_are_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

revoke all privileges on function private.enqueue_due_autonomous_sourcing_learning_runs(integer, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.claim_autonomous_sourcing_learning_run(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.begin_autonomous_sourcing_learning_attempt(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.record_autonomous_sourcing_learning_attempt(uuid, uuid, text, text, integer, integer, bigint, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.complete_autonomous_sourcing_learning_run(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.fail_autonomous_sourcing_learning_run(uuid, uuid, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.dead_letter_autonomous_sourcing_learning_run(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.begin_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function private.enqueue_due_autonomous_sourcing_learning_runs(integer, uuid)
to provena_worker;
grant execute on function private.claim_autonomous_sourcing_learning_run(uuid)
to provena_worker;
grant execute on function private.begin_autonomous_sourcing_learning_attempt(uuid, uuid)
to provena_worker;
grant execute on function private.record_autonomous_sourcing_learning_attempt(uuid, uuid, text, text, integer, integer, bigint, text)
to provena_worker;
grant execute on function private.complete_autonomous_sourcing_learning_run(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text)
to provena_worker;
grant execute on function private.fail_autonomous_sourcing_learning_run(uuid, uuid, text)
to provena_worker;
grant execute on function private.dead_letter_autonomous_sourcing_learning_run(uuid)
to provena_worker;
grant execute on function private.begin_autonomous_sourcing_judgement_batch_v2(uuid, uuid, uuid)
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
    'autonomous_sourcing_learning_runs',
    'autonomous_sourcing_learning_run_decisions'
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
      raise exception 'A learning run table is not locked down: %', table_name;
    end if;
  end loop;

  if not exists (
    select 1 from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgrelid = pg_catalog.to_regclass(
        'app.autonomous_sourcing_learning_run_decisions')
      and trigger_row.tgname = 'autonomous_sourcing_learning_run_decisions_immutable'
      and not trigger_row.tgisinternal) then
    raise exception 'The learning run decisions are not immutable.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname in (
        'job_runs_autonomous_sourcing_learning_shape_check',
        'autonomous_sourcing_policy_versions_learning_trigger_check')
      and not constraint_row.convalidated)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
        'job_runs_autonomous_sourcing_learning_shape_check',
        'autonomous_sourcing_policy_versions_learning_trigger_check')) <> 2 then
    raise exception 'A learning run check is missing or not validated.';
  end if;

  if (select policy_row.decision_batch_min || ':' || policy_row.cycle_decided_percent
        || ':' || policy_row.learning_decisions_max
      from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1) is distinct from '10:80:150' then
    raise exception 'Policy version 1 does not read 10 decisions, 80 percent and 150 decisions.';
  end if;

  -- Every marker applied, and the text each replaced gone.
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.request_autonomous_sourcing_cycle(uuid,uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure),
      'private.autonomous_sourcing_current_learnings_version(p_role_id)') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.open_autonomous_sourcing_cycle(uuid,uuid,text)'::pg_catalog.regprocedure),
      'private.autonomous_sourcing_current_learnings_version(p_role_id)') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.settle_autonomous_sourcing_judgement_batch(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)'::pg_catalog.regprocedure),
      '(run_record.input_manifest_json ->> ''learningsVersionId'')::uuid') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.settle_autonomous_sourcing_judgement_batch(uuid,uuid,uuid,text,jsonb,text,integer,integer,bigint,text)'::pg_catalog.regprocedure),
      'cycle_record.role_brain_version_id, null, p_ai_run_id') <> 0 then
    raise exception 'A patched autonomous sourcing body does not read as expected.';
  end if;

  if exists (
    select 1
    from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    cross join (values
      ('private.enqueue_due_autonomous_sourcing_learning_runs(integer,uuid)'),
      ('private.claim_autonomous_sourcing_learning_run(uuid)'),
      ('private.begin_autonomous_sourcing_learning_attempt(uuid,uuid)'),
      ('private.record_autonomous_sourcing_learning_attempt(uuid,uuid,text,text,integer,integer,bigint,text)'),
      ('private.complete_autonomous_sourcing_learning_run(uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text)'),
      ('private.fail_autonomous_sourcing_learning_run(uuid,uuid,text)'),
      ('private.dead_letter_autonomous_sourcing_learning_run(uuid)'),
      ('private.begin_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid)')
    ) as doors(signature)
    where pg_catalog.has_function_privilege(runtime_role.role_name, doors.signature, 'EXECUTE')
  ) then
    raise exception 'A learning run door is callable by a role other than the worker runtime.';
  end if;
  foreach door in array array[
    'private.enqueue_due_autonomous_sourcing_learning_runs(integer,uuid)',
    'private.claim_autonomous_sourcing_learning_run(uuid)',
    'private.begin_autonomous_sourcing_learning_attempt(uuid,uuid)',
    'private.record_autonomous_sourcing_learning_attempt(uuid,uuid,text,text,integer,integer,bigint,text)',
    'private.complete_autonomous_sourcing_learning_run(uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text)',
    'private.fail_autonomous_sourcing_learning_run(uuid,uuid,text)',
    'private.dead_letter_autonomous_sourcing_learning_run(uuid)',
    'private.begin_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'The worker runtime cannot call a learning run door: %', door;
    end if;
  end loop;

  foreach helper in array array[
    'private.autonomous_sourcing_learning_reserve_micro_usd()',
    'private.autonomous_sourcing_learning_example_kind(text,text)',
    'private.autonomous_sourcing_current_learnings_version(uuid)',
    'private.autonomous_sourcing_learning_new_decision_count(uuid)',
    'private.autonomous_sourcing_cycle_decided_share(uuid)',
    'private.interrupt_autonomous_sourcing_learning_run(uuid)',
    'private.finish_autonomous_sourcing_learning_run(uuid,text,text,text)',
    'private.autonomous_sourcing_learning_answer_is_valid(jsonb)',
    'private.autonomous_sourcing_learning_counts_are_valid(jsonb)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A learning run helper is callable by a runtime role: %', helper;
    end if;
  end loop;
end
$check$;

-- Additive for a deployed build: two new tables, three defaulted policy columns
-- that no deployed door lists or returns, one check on a job type no deployed
-- build writes, replaced and patched bodies that keep every signature, result
-- shape and outcome (a deployed build's cycles and judgements simply take the
-- version the database stamps), and eight worker doors only the new worker calls.
-- The worker minimum moves to this revision and nothing else does: the web build
-- calls nothing new, and the ledger floor stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261121232130', '20261117030958', null);

reset search_path;
reset role;

commit;
