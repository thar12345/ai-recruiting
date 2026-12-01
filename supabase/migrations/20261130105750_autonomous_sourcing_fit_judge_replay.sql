-- PRO-794. The fit kind of the operator judge replay: the new fit judge (PRO-792) re-judges the
-- profiles a Client Placement Lead already decided, against the Role's current brief, so its verdicts
-- can be read beside the Lead's own before it is switched on for a real Role.
--
-- A fit replay is a third kind of replay row, in the same three tables as the batch judge's, so the
-- one-active rule, the consent and redaction rules, the sweep, the cost cap and the report's cube are
-- the ones that already exist. What is new: the Role's brief, snapshotted once through PRO-781 and
-- pinned on the replay before any call; one decided profile to a judgement batch, with two attempts of
-- at most two calls (the answer, then one repair turn for what code rejected) exactly as the engine's
-- fit judge runs one; an estimate of four calls a profile, which the operator accepts as a maximum
-- before anything is requested; and a stored answer that holds only readings, their basis, hit keys,
-- verdicts, turns, rank and confidence. No quote, inference, reason, still-to-check line, brief text or
-- profile is stored on a replay row, written to an event or printed by a report.
--
-- Nothing here changes a judgement, a decision, a result, a cycle, a prompt row or a figure of a Role.
-- The batch judge's request, claim, begin, settle and finalize doors are untouched; their kinds keep
-- working because each new check holds their old branches as they were.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- 0. What this migration relies on
-- ---------------------------------------------------------------------------

do $check$
declare
  required_name text;
  expectation record;
begin
  foreach required_name in array array[
    'app.autonomous_sourcing_briefs', 'app.autonomous_sourcing_judge_replays',
    'app.autonomous_sourcing_judge_replay_batches',
    'app.autonomous_sourcing_judge_replay_results', 'app.autonomous_sourcing_judgements',
    'app.autonomous_sourcing_results', 'app.autonomous_sourcing_role_persona_versions',
    'app.autonomous_sourcing_role_persona_companies',
    'app.autonomous_sourcing_target_companies', 'app.role_brains', 'app.role_brain_versions',
    'app.company_brains', 'app.client_company_stages', 'app.ai_prompt_versions', 'app.ai_runs',
    'app.ai_run_sources', 'app.job_runs', 'app.outbox_events', 'app.idempotency_records',
    'app.audit_events', 'app.person_profile_snapshots']
  loop
    if pg_catalog.to_regclass(required_name) is null then
      raise exception 'The fit judge replay relies on % and it is missing.', required_name;
    end if;
  end loop;
  foreach required_name in array array[
    'private.autonomous_sourcing_judge_replay_eligible(uuid,timestamp with time zone)',
    'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)',
    'private.autonomous_sourcing_replay_verdict_is_bounded(jsonb,text[],text,text)',
    'private.autonomous_sourcing_judge_learnings(uuid,uuid)',
    'private.autonomous_sourcing_judgement_reserve_micro_usd()',
    'private.autonomous_sourcing_fit_judge_projection_version()',
    'private.autonomous_sourcing_fit_repair_json_is_valid(jsonb)',
    'private.current_autonomous_sourcing_policy()',
    'private.finish_autonomous_sourcing_judge_replay(uuid,text,text,text,text)',
    'private.interrupt_autonomous_sourcing_judge_replay_batches(uuid)',
    'private.close_autonomous_sourcing_judge_replay_rows(uuid,uuid)',
    'private.sweep_autonomous_sourcing_judge_replays(timestamp with time zone)',
    'private.find_person_suppression(uuid,uuid)',
    'private.company_training_use_allowed_at(uuid,timestamp with time zone)',
    'private.role_brain_seniority_band_is_valid(jsonb)',
    'private.ai_run_cost_is_valid(bigint,text)', 'private.ai_run_is_open(uuid)',
    'private.record_ai_run_cost(uuid,boolean,bigint,text)']
  loop
    if pg_catalog.to_regprocedure(required_name) is null then
      raise exception 'The fit judge replay relies on % and it is missing.', required_name;
    end if;
  end loop;

  -- The fit judge's prompt row and the capability it is stored under.
  if not exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.id = 'ad000000-0000-4000-8000-000000000001'::uuid
      and prompt_row.capability = 'autonomous_sourcing_fit_judge'
  ) then
    raise exception 'The fit judge replay relies on the fit judge prompt row and it is missing.';
  end if;

  -- The selection a fit replay reads is the one that keeps the head of each decision chain and only
  -- when it is an answer, so an undone or superseded decision is never replayed.
  if not exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.oid = 'private.autonomous_sourcing_judge_replay_eligible(uuid,timestamp with time zone)'::pg_catalog.regprocedure
      and pg_catalog.strpos(proc_row.prosrc,
        'private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)') > 0
      and pg_catalog.strpos(proc_row.prosrc,
        'later_row.supersedes_decision_id = decision_row.id') > 0
  ) then
    raise exception 'The judge replay selection no longer keeps the head of each decision chain.';
  end if;

  -- The helper this migration replaces is the one it was written against.
  for expectation in
    select * from (values
      ('private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)',
        '32a7e9c38d9a8dc1de023b1206eccd18')
    ) as expected (signature, body_hash)
  loop
    if (select pg_catalog.md5(proc_row.prosrc) from pg_catalog.pg_proc as proc_row
        where proc_row.oid = expectation.signature::pg_catalog.regprocedure)
      is distinct from expectation.body_hash then
      raise exception 'The body of % is not the one the fit judge replay was written against.',
        expectation.signature;
    end if;
  end loop;

  -- The checks this migration widens exist under the names it replaces.
  if (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_judge_replays'::pg_catalog.regclass
        and constraint_row.conname in (
          'autonomous_sourcing_judge_replays_kind_check',
          'autonomous_sourcing_judge_replays_kind_shape_check',
          'autonomous_sourcing_judge_replays_stop_reason_check')) <> 3
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_judge_replay_results'::pg_catalog.regclass
        and constraint_row.conname = 'autonomous_sourcing_judge_replay_results_invalid_reason_check') <> 1
  then
    raise exception 'The judge replay checks the fit judge replay widens are missing.';
  end if;

  -- Nothing of this migration exists yet.
  if exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid in (
        'app.autonomous_sourcing_judge_replays'::pg_catalog.regclass,
        'app.autonomous_sourcing_judge_replay_results'::pg_catalog.regclass)
      and attribute_row.attname like 'fit\_%' and not attribute_row.attisdropped
  ) or exists (
    select 1 from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname like '%fit\_judge\_replay%'
  ) or exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname in (
      'autonomous_sourcing_judge_replays_fit_brief_check',
      'autonomous_sourcing_judge_replays_fit_brief_fkey',
      'autonomous_sourcing_judge_replay_results_fit_check',
      'job_runs_autonomous_sourcing_fit_judge_replay_shape_check')
  ) then
    raise exception 'The fit judge replay objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The replay row: a kind, the brief it pinned and the calls it may make
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_judge_replays
  add column fit_max_model_calls integer,
  add column fit_brief_id uuid;

alter table app.autonomous_sourcing_judge_replays
  add constraint autonomous_sourcing_judge_replays_fit_brief_fkey
  foreign key (fit_brief_id, role_id)
  references app.autonomous_sourcing_briefs (id, role_id) on delete restrict;
create index autonomous_sourcing_judge_replays_fit_brief_idx
  on app.autonomous_sourcing_judge_replays (fit_brief_id, role_id)
  where fit_brief_id is not null;

comment on column app.autonomous_sourcing_judge_replays.fit_max_model_calls is
  'For a fit replay, the most model calls the request accepted: four for each selected decision. Null for another kind.';
comment on column app.autonomous_sourcing_judge_replays.fit_brief_id is
  'For a fit replay, the snapshot of the Role''s brief the worker pinned before any call; every call reads this one brief. Null until pinned and for another kind.';

alter table app.autonomous_sourcing_judge_replays
  drop constraint autonomous_sourcing_judge_replays_kind_check;
alter table app.autonomous_sourcing_judge_replays
  add constraint autonomous_sourcing_judge_replays_kind_check
  check (kind in ('prompt', 'learning', 'fit')) not valid;
alter table app.autonomous_sourcing_judge_replays
  validate constraint autonomous_sourcing_judge_replays_kind_check;

alter table app.autonomous_sourcing_judge_replays
  drop constraint autonomous_sourcing_judge_replays_kind_shape_check;
alter table app.autonomous_sourcing_judge_replays
  add constraint autonomous_sourcing_judge_replays_kind_shape_check check (
    (kind = 'prompt' and learnings_version_id is null and learning_prompt_version_id is null
      and test_cycle_id is null and training_cycle_id is null and learning_cutoff_at is null
      and learning_status is null and learning_stop_reason is null
      and learning_attempt_count = 0 and learning_current_ai_run_id is null
      and learning_cost_micro_usd = 0 and learnings_json is null and examples_json is null
      and fit_max_model_calls is null and fit_brief_id is null)
    or (kind = 'learning' and role_id is not null and learning_prompt_version_id is not null
      and test_cycle_id is not null and training_cycle_id is not null
      and learning_cutoff_at is not null and learning_status is not null
      and fit_max_model_calls is null and fit_brief_id is null)
    or (kind = 'fit' and role_id is not null and learnings_version_id is null
      and learning_prompt_version_id is null and test_cycle_id is null
      and training_cycle_id is null and learning_cutoff_at is null
      and learning_status is null and learning_stop_reason is null
      and learning_attempt_count = 0 and learning_current_ai_run_id is null
      and learning_cost_micro_usd = 0 and learnings_json is null and examples_json is null
      and fit_max_model_calls between 4 and 4000
      and fit_max_model_calls = 4 * selected_count)) not valid;
alter table app.autonomous_sourcing_judge_replays
  validate constraint autonomous_sourcing_judge_replays_kind_shape_check;

alter table app.autonomous_sourcing_judge_replays
  drop constraint autonomous_sourcing_judge_replays_stop_reason_check;
alter table app.autonomous_sourcing_judge_replays
  add constraint autonomous_sourcing_judge_replays_stop_reason_check check (
    stop_reason is null or (status = 'completed' and (
      stop_reason in ('cost_cap_reached', 'prompt_unavailable', 'judge_unavailable', 'rounds_exhausted')
      or (kind = 'learning' and stop_reason in (
        'learning_prompt_unavailable', 'learning_output_invalid', 'learning_agent_unavailable',
        'learning_provider_failed', 'learning_completion_refused', 'consent_withdrawn'))
      or (kind = 'fit' and stop_reason = 'brief_not_ready')))) not valid;
alter table app.autonomous_sourcing_judge_replays
  validate constraint autonomous_sourcing_judge_replays_stop_reason_check;

-- A fit replay that is done has the brief it judged against, unless it stopped because there was none.
-- While it runs the brief is pinned by its first step, so a judging replay may not have one yet.
alter table app.autonomous_sourcing_judge_replays
  add constraint autonomous_sourcing_judge_replays_fit_brief_check check (
    kind <> 'fit' or fit_brief_id is not null or status in ('queued', 'judging')
    or stop_reason = 'brief_not_ready' or error_code is not null) not valid;
alter table app.autonomous_sourcing_judge_replays
  validate constraint autonomous_sourcing_judge_replays_fit_brief_check;

-- ---------------------------------------------------------------------------
-- 2. The result row: what a fit answer is allowed to keep
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_judge_replay_results
  add column fit_turns smallint,
  add column fit_inferred_count smallint,
  add column fit_inferred_met_count smallint,
  add column fit_rank smallint,
  add column fit_confidence text;

comment on column app.autonomous_sourcing_judge_replay_results.fit_turns is
  'For a fit replay, the turns of the attempt that last answered: 1 for the answer, 2 when it was repaired. Null before an answer and for another kind.';
comment on column app.autonomous_sourcing_judge_replay_results.fit_inferred_count is
  'For a judged fit result, how many must-have readings the model drew from facts on the profile rather than read off it. A count, never the inference.';
comment on column app.autonomous_sourcing_judge_replay_results.fit_inferred_met_count is
  'Of fit_inferred_count, the readings that are met, which is what lets a report split strong approval by basis.';
comment on column app.autonomous_sourcing_judge_replay_results.fit_rank is
  'For a judged fit result, how many nice-to-haves the code finally read as met. Never changes a verdict.';
comment on column app.autonomous_sourcing_judge_replay_results.fit_confidence is
  'For a judged fit result, the model''s own confidence: high, medium or low.';

alter table app.autonomous_sourcing_judge_replay_results
  add constraint autonomous_sourcing_judge_replay_results_fit_check check (
    (fit_inferred_count is null and fit_inferred_met_count is null and fit_rank is null
      and fit_confidence is null
      and (fit_turns is null or (status in ('pending', 'invalid') and fit_turns between 1 and 2)))
    or (status = 'judged' and fit_turns between 1 and 2
      and fit_inferred_count between 0 and pg_catalog.jsonb_array_length(readings_json)
      and fit_inferred_met_count between 0 and fit_inferred_count
      and fit_rank between 0 and 20 and fit_confidence in ('high', 'medium', 'low'))) not valid;
alter table app.autonomous_sourcing_judge_replay_results
  validate constraint autonomous_sourcing_judge_replay_results_fit_check;

alter table app.autonomous_sourcing_judge_replay_results
  drop constraint autonomous_sourcing_judge_replay_results_invalid_reason_check;
alter table app.autonomous_sourcing_judge_replay_results
  add constraint autonomous_sourcing_judge_replay_results_invalid_reason_check check (
    invalid_reason is null or invalid_reason in (
      'output_invalid', 'missing_from_answer', 'must_have_coverage', 'nice_to_have_coverage',
      'unknown_anti_pattern', 'protected_attribute')) not valid;
alter table app.autonomous_sourcing_judge_replay_results
  validate constraint autonomous_sourcing_judge_replay_results_invalid_reason_check;

-- ---------------------------------------------------------------------------
-- 3. The job run of a fit replay
-- ---------------------------------------------------------------------------

alter table app.job_runs
  add constraint job_runs_autonomous_sourcing_fit_judge_replay_shape_check check (
    job_type <> 'replay-autonomous-sourcing-fit-judgement-v1' or (
      workload_lane = 'bulk'
      and subject_type = 'autonomous_sourcing_judge_replay'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_autonomous_sourcing_fit_judge_replay_shape_check;

-- ---------------------------------------------------------------------------
-- 4. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The decisions of a Role a fit replay may judge, as the batch judge's replay selects them (the head of
-- each decision chain, kept only when it is an approval or a rejection, with the consent, redaction and
-- suppression exclusions), except for the projection exclusion. The batch judge's input is a stored
-- projection that its replay can only repeat, so it excludes a judgement made under another projection;
-- the fit judge rebuilds its input from the snapshot, so a person is excluded only when suppressed.
create function private.autonomous_sourcing_fit_judge_replay_eligible(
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
    eligible_row.result_id,
    eligible_row.role_id,
    eligible_row.decision_id,
    eligible_row.judgement_id,
    eligible_row.human_decision,
    eligible_row.reject_sample,
    eligible_row.decided_at,
    eligible_row.original_verdict,
    eligible_row.original_prompt_version_id,
    eligible_row.role_brain_version_id,
    eligible_row.learnings_version_id,
    eligible_row.projection_version,
    eligible_row.profile_snapshot_id,
    eligible_row.estimated_characters,
    case
      when eligible_row.exclusion = 'projection' then
        case when private.find_person_suppression(role_row.company_id, result_row.person_id)
          is not null then 'suppressed' end
      else eligible_row.exclusion
    end
  from private.autonomous_sourcing_judge_replay_eligible(p_role_id, p_as_of) as eligible_row
  join app.autonomous_sourcing_results as result_row
    on result_row.id = eligible_row.result_id and result_row.role_id = eligible_row.role_id
  join app.roles as role_row on role_row.id = eligible_row.role_id
  order by eligible_row.decided_at desc, eligible_row.decision_id desc;
$function$;

comment on function private.autonomous_sourcing_fit_judge_replay_eligible(uuid, timestamptz) is
  'The decisions a fit replay may judge: the judge replay''s selection with the projection exclusion re-evaluated, because the fit judge rebuilds its input from the snapshot.';

-- The persona that found a person, as its objective fields: where the search looked, never what the
-- person must be, as the fit judge's begin door builds it for a result. That door holds the same text
-- inline, and suite 375 proves the two give the same JSON for the same result.
create function private.autonomous_sourcing_fit_judge_replay_persona_json(p_result_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'titles', version_row.spec_json -> 'titles',
    'sourceCompanies', coalesce((
      select pg_catalog.jsonb_agg(target_row.name order by company_row.ordinal)
      from app.autonomous_sourcing_role_persona_companies as company_row
      join app.autonomous_sourcing_target_companies as target_row
        on target_row.id = company_row.target_company_id
        and target_row.role_id = company_row.role_id
      where company_row.persona_version_id = version_row.id
        and company_row.kind = 'source'), '[]'::jsonb),
    'employment', version_row.spec_json -> 'employment',
    'pastEmployers', coalesce((
      select pg_catalog.jsonb_agg(target_row.name order by company_row.ordinal)
      from app.autonomous_sourcing_role_persona_companies as company_row
      join app.autonomous_sourcing_target_companies as target_row
        on target_row.id = company_row.target_company_id
        and target_row.role_id = company_row.role_id
      where company_row.persona_version_id = version_row.id
        and company_row.kind = 'past'), '[]'::jsonb),
    'locations', version_row.spec_json -> 'locations',
    'experienceYears', version_row.spec_json -> 'experienceYears',
    'minTenureMonths', version_row.spec_json -> 'minTenureMonths',
    'educationLevel', version_row.spec_json -> 'educationLevel')
  from app.autonomous_sourcing_results as result_row
  join app.autonomous_sourcing_role_persona_versions as version_row
    on version_row.id = result_row.role_persona_version_id
    and version_row.role_id = result_row.role_id
  where result_row.id = p_result_id;
$function$;

comment on function private.autonomous_sourcing_fit_judge_replay_persona_json(uuid) is
  'The persona JSON the fit judge''s begin door builds for a result, or null when no persona found the person.';

-- ---------------------------------------------------------------------------
-- 5. The request door
-- ---------------------------------------------------------------------------

-- A release operator asks for a replay of the fit judge over one Role's current decisions. A dry run
-- (`estimate`) writes nothing. A real request writes the replay, its results, the event and the job run
-- together, and only when the operator has accepted at least the most calls the selection could take:
-- four for each decision. The brief is not read here, only checked to be buildable (an approved Role
-- Brain with a seniority band, a Company Brain and a client stage); the worker builds and pins it.
create function private.request_autonomous_sourcing_fit_judge_replay(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_prompt_version_id uuid,
  p_role_id uuid,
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
  scope_count integer,
  selected_count integer,
  excluded_consent_count integer,
  skipped_redacted_count integer,
  skipped_suppressed_count integer,
  estimated_batch_count integer,
  estimated_max_model_calls integer,
  estimated_max_cost_micro_usd bigint,
  was_replayed boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();
  as_of timestamptz := pg_catalog.transaction_timestamp();
  actor_record app.members%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  role_record app.roles%rowtype;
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
  n_suppressed integer;
  n_selected integer;
  n_calls integer;
  n_cost bigint;
  selected_rows jsonb;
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
    if p_prompt_version_id is null or p_role_id is null or p_dry_run is null
      or p_max_decisions is null or p_max_decisions not between 1 and 1000
      or p_cost_cap_micro_usd is null or p_cost_cap_micro_usd < 1
      or p_cost_cap_micro_usd > 50000000
      or (p_accepted_max_model_calls is not null and p_accepted_max_model_calls < 0)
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
      or prompt_record.capability <> 'autonomous_sourcing_fit_judge' then
      result_outcome := 'prompt_not_found';
      exit door;
    end if;
    if prompt_record.retired_at is not null then
      result_outcome := 'prompt_retired';
      exit door;
    end if;
    -- The step sends the schema the prompt row holds and resolves answers against the contracts schema
    -- the first version was seeded with, so a row with another schema cannot be replayed.
    if prompt_record.schema_hash is distinct from (
      select first_row.schema_hash from app.ai_prompt_versions as first_row
      where first_row.id = 'ad000000-0000-4000-8000-000000000001'::uuid) then
      result_outcome := 'prompt_schema_unsupported';
      exit door;
    end if;
    select role_row.* into role_record from app.roles as role_row where role_row.id = p_role_id;
    if role_record.id is null then
      result_outcome := 'role_not_found';
      exit door;
    end if;
    -- A brief can be built when the Role has an approved Role Brain with a seniority band, its Company
    -- has a Company Brain and a client stage. The worker builds it, screens it and pins it.
    if not exists (
        select 1
        from app.role_brains as brain_row
        join app.role_brain_versions as version_row on version_row.id = brain_row.current_version_id
        where brain_row.role_id = role_record.id
          and brain_row.latest_approved_version_id = brain_row.current_version_id
          and version_row.seniority_band_json is not null
          and private.role_brain_seniority_band_is_valid(version_row.seniority_band_json))
      or not exists (
        select 1 from app.company_brains as company_brain_row
        where company_brain_row.company_id = role_record.company_id
          and company_brain_row.current_version_id is not null)
      or not exists (
        select 1 from app.client_company_stages as stage_row
        where stage_row.company_id = role_record.company_id) then
      result_outcome := 'brief_not_ready';
      exit door;
    end if;

    if not p_dry_run then
      -- A queued replay whose event was never delivered is not worth waiting for, and neither is a judging
      -- one whose run was lost; the sweep ends both, as the batch judge's request does.
      perform private.sweep_autonomous_sourcing_judge_replays(as_of);

      request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'actorMemberId', p_actor_member_id,
          'actorAuthUserId', p_actor_auth_user_id,
          'promptVersionId', p_prompt_version_id,
          'roleId', p_role_id,
          'maxDecisions', p_max_decisions,
          'costCapMicroUsd', p_cost_cap_micro_usd,
          'acceptedMaxModelCalls', p_accepted_max_model_calls)::text, 'UTF8'), 'sha256'), 'hex');
      insert into app.idempotency_records (
        scope, idempotency_key, request_hash, status, started_at, expires_at
      ) values (
        'autonomous_sourcing.fit_judge_replay', p_idempotency_key::text, request_hash,
        'processing', as_of, as_of + interval '7 days'
      ) on conflict (scope, idempotency_key) do nothing
      returning id into inserted_idempotency_id;
      select record_row.* into idempotency_record
      from app.idempotency_records as record_row
      where record_row.scope = 'autonomous_sourcing.fit_judge_replay'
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
        n_suppressed := replay_record.skipped_suppressed_count;
        n_calls := replay_record.fit_max_model_calls;
        n_cost := replay_record.fit_max_model_calls::bigint * reserve;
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
        select * from private.autonomous_sourcing_fit_judge_replay_eligible(p_role_id, as_of)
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
          '[]'::jsonb) from picked as picked_row)
      into n_scope, n_consent, n_redacted, n_suppressed, n_selected, selected_rows;
      if n_selected = 0 then
        refusal := 'nothing_to_replay';
      else
        n_calls := n_selected * 4;
        n_cost := n_calls::bigint * reserve;
        if not p_dry_run
          and (p_accepted_max_model_calls is null or p_accepted_max_model_calls < n_calls) then
          refusal := 'estimate_exceeded';
        end if;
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
        'provena/autonomous-sourcing-fit-judge-replay.requested.v1',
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
        'autonomous-sourcing-fit-judge-replay.requested.v1:' || created_replay_id::text,
        p_correlation_id,
        null
      );
      insert into app.job_runs (
        id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id,
        workflow_outbox_event_id
      ) values (
        created_job_run_id, 'replay-autonomous-sourcing-fit-judgement-v1', 'bulk',
        'autonomous_sourcing_judge_replay', created_replay_id,
        'pending'::app.work_status, 1, created_replay_id::text,
        pg_catalog.jsonb_build_object(
          'replayId', created_replay_id,
          'kind', 'fit',
          'promptVersionId', p_prompt_version_id,
          'roleId', p_role_id),
        p_correlation_id,
        created_outbox_id
      );
      insert into app.autonomous_sourcing_judge_replays (
        id, kind, role_id, prompt_version_id, max_decisions, cost_cap_micro_usd,
        scope_count, selected_count, excluded_consent_count, skipped_redacted_count,
        skipped_projection_count, skipped_suppressed_count, job_run_id,
        requested_by_member_id, correlation_id, created_at, updated_at, fit_max_model_calls
      ) values (
        created_replay_id, 'fit', p_role_id, p_prompt_version_id, p_max_decisions,
        p_cost_cap_micro_usd, n_scope, n_selected, n_consent, n_redacted, 0,
        n_suppressed, created_job_run_id, actor_record.id, p_correlation_id, as_of, as_of,
        n_calls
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
      'autonomous_sourcing.fit_judge_replay_requested',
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
        'acceptedMaxModelCalls', p_accepted_max_model_calls,
        'scopeCount', n_scope,
        'selectedCount', n_selected,
        'excludedConsentCount', n_consent,
        'skippedRedactedCount', n_redacted,
        'skippedSuppressedCount', n_suppressed,
        'estimatedMaxModelCalls', n_calls),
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
    n_consent, n_redacted, n_suppressed, n_selected, n_calls, n_cost, replayed;
end
$function$;

comment on function private.request_autonomous_sourcing_fit_judge_replay(uuid, uuid, uuid, uuid, integer, bigint, integer, uuid, uuid, boolean) is
  'Release operator door: estimates or requests a replay of the fit judge over one Role''s current decisions. A request needs an accepted maximum of at least four calls for each decision and writes ids and counts only.';

-- ---------------------------------------------------------------------------
-- 6. The worker's doors
-- ---------------------------------------------------------------------------

-- Claims a fit replay for one step. The first claim plans the batches: one decided profile to a batch,
-- newest decision first, because the fit judge reads one profile a call. A lapsed claim's in-flight
-- calls are settled as interrupted and charged first, and never sent again. Lock order in every door of
-- this section: replay, job run, batch, AI run, replay result.
create function private.claim_autonomous_sourcing_fit_judge_replay(p_replay_id uuid)
returns table (
  outcome text,
  claim_token uuid,
  lease_expires_at timestamptz,
  role_id uuid,
  brief_id uuid,
  pending_json jsonb
)
language plpgsql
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
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::uuid, null::jsonb;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id
  for update;
  if replay_record.id is null or replay_record.kind <> 'fit' then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::uuid, null::jsonb;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id
    and job_row.job_type = 'replay-autonomous-sourcing-fit-judgement-v1'
    and job_row.subject_type = 'autonomous_sourcing_judge_replay'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::uuid, null::jsonb;
    return;
  end if;

  if replay_record.status in ('completed', 'failed')
    or job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::uuid,
      null::uuid, null::jsonb;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > claimed_time
  then
    return query select 'busy'::text, null::uuid, job_run_record.lease_expires_at, null::uuid,
      null::uuid, null::jsonb;
    return;
  end if;

  -- The previous claimant's lease lapsed: whatever it left in flight is not sent again.
  perform private.interrupt_autonomous_sourcing_judge_replay_batches(replay_record.id);

  if replay_record.status = 'queued' then
    with items as (
      select result_row.result_id, result_row.role_id, result_row.role_brain_version_id,
        result_row.learnings_version_id,
        (pg_catalog.row_number() over (
          order by result_row.decided_at desc, result_row.decision_id desc) - 1)::integer
          as batch_index
      from app.autonomous_sourcing_judge_replay_results as result_row
      where result_row.replay_id = replay_record.id and result_row.status = 'pending'
    ), created as (
      insert into app.autonomous_sourcing_judge_replay_batches (
        replay_id, role_id, batch_index, role_brain_version_id, learnings_version_id,
        created_at, updated_at
      )
      select replay_record.id, item_row.role_id, item_row.batch_index,
        item_row.role_brain_version_id, item_row.learnings_version_id, claimed_time, claimed_time
      from items as item_row
      returning id, batch_index
    )
    update app.autonomous_sourcing_judge_replay_results as result_row set
      batch_id = created_row.id
    from items as item_row
    join created as created_row on created_row.batch_index = item_row.batch_index
    where result_row.replay_id = replay_record.id
      and result_row.result_id = item_row.result_id;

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
      'attemptCount', batch_row.attempt_count,
      'resultId', result_row.result_id)
    order by batch_row.batch_index), '[]'::jsonb)
  into pending_batches
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  join app.autonomous_sourcing_judge_replay_results as result_row
    on result_row.batch_id = batch_row.id and result_row.replay_id = batch_row.replay_id
  where batch_row.replay_id = replay_record.id and batch_row.status = 'pending'
    and batch_row.attempt_count < 2;

  return query select 'claimed'::text, new_claim_token, new_lease_expires_at,
    replay_record.role_id, replay_record.fit_brief_id, pending_batches;
end
$function$;

comment on function private.claim_autonomous_sourcing_fit_judge_replay(uuid) is
  'Worker door: claims a fit replay for one step, plans its batches (one decided profile each) on the first claim and lists the batches still pending.';

-- Pins the Role's brief on the replay before any call. A repeat of the same brief is a replay of the
-- answer, another brief is refused, and a brief of another Role is refused: every call of a replay reads
-- one brief.
create function private.pin_autonomous_sourcing_fit_judge_replay_brief(
  p_replay_id uuid,
  p_claim_token uuid,
  p_brief_id uuid
)
returns table (outcome text)
language plpgsql
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  job_run_record app.job_runs%rowtype;
  pinned_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_replay_id is null or p_claim_token is null or p_brief_id is null then
    return query select 'invalid_request'::text;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id
  for update;
  if replay_record.id is null or replay_record.kind <> 'fit' then
    return query select 'not_found'::text;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id
    and job_row.job_type = 'replay-autonomous-sourcing-fit-judgement-v1'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if replay_record.status <> 'judging'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pinned_time
  then
    return query select 'stale'::text;
    return;
  end if;
  if not exists (
    select 1 from app.autonomous_sourcing_briefs as brief_row
    where brief_row.id = p_brief_id and brief_row.role_id = replay_record.role_id
  ) then
    return query select 'invalid_request'::text;
    return;
  end if;
  if replay_record.fit_brief_id = p_brief_id then
    return query select 'replayed'::text;
    return;
  end if;
  if replay_record.fit_brief_id is not null then
    return query select 'invalid_request'::text;
    return;
  end if;
  update app.autonomous_sourcing_judge_replays as replay_row set
    fit_brief_id = p_brief_id,
    lock_version = replay_row.lock_version + 1,
    updated_at = pinned_time
  where replay_row.id = replay_record.id;
  return query select 'pinned'::text;
end
$function$;

comment on function private.pin_autonomous_sourcing_fit_judge_replay_brief(uuid, uuid, uuid) is
  'Worker door: pins the snapshot of the Role''s brief on a fit replay under the claim, once.';

-- Admits one call for one decided profile. A profile gets two attempts of at most two calls: the
-- answer (turn 1) and, when code rejected part of it, one repair turn (turn 2) that names the first
-- turn's run. Everything that could stop the call is checked before anything is written: the claim,
-- the pinned brief, the profile's consent, redaction and suppression now, the repair turn the first
-- turn allows, the prompt row, and the replay's own cost cap counting every claimed batch at the
-- reserve. A profile that may no longer be judged is skipped and never sent.
create function private.begin_autonomous_sourcing_fit_judge_replay_batch(
  p_replay_id uuid,
  p_claim_token uuid,
  p_batch_id uuid,
  p_repair_of_ai_run_id uuid
)
returns table (
  outcome text,
  batch_claim_token uuid,
  ai_run_id uuid,
  attempt_number integer,
  turn integer,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  projection_version integer,
  brief_id uuid,
  brief_json jsonb,
  persona_version_id uuid,
  persona_json jsonb,
  learnings_version_id uuid,
  learnings_json jsonb,
  examples_json jsonb,
  seniority_band_json jsonb,
  result_id uuid,
  profile_snapshot_id uuid,
  profile_json jsonb
)
language plpgsql
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  job_run_record app.job_runs%rowtype;
  batch_record app.autonomous_sourcing_judge_replay_batches%rowtype;
  repair_record app.ai_runs%rowtype;
  member_record app.autonomous_sourcing_judge_replay_results%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  snapshot_record app.person_profile_snapshots%rowtype;
  begun_time timestamptz := pg_catalog.transaction_timestamp();
  consent_time timestamptz := pg_catalog.clock_timestamp();
  member_count integer;
  claimed_reserved bigint;
  skip_why text;
  next_attempt integer;
  next_turn integer;
  call_number integer;
  persona_version uuid;
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_batch_token uuid := pg_catalog.gen_random_uuid();
  brief_value jsonb;
  persona_value jsonb;
  lines_value jsonb;
begin
  if p_replay_id is null or p_claim_token is null or p_batch_id is null then
    outcome := 'invalid_request';
    return next;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id
  for update;
  if replay_record.id is null or replay_record.kind <> 'fit' then
    outcome := 'not_found';
    return next;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id
    and job_row.job_type = 'replay-autonomous-sourcing-fit-judgement-v1'
  for update;
  if job_run_record.id is null
    or replay_record.status <> 'judging'
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= begun_time
  then
    outcome := 'stale';
    return next;
    return;
  end if;

  select batch_row.* into batch_record
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  where batch_row.id = p_batch_id and batch_row.replay_id = replay_record.id
  for update;
  select (pg_catalog.count(*))::integer into member_count
  from app.autonomous_sourcing_judge_replay_results as member_row
  where member_row.replay_id = replay_record.id and member_row.batch_id = p_batch_id;
  if batch_record.id is null or member_count <> 1 then
    outcome := 'not_found';
    return next;
    return;
  end if;
  if batch_record.status = 'claimed' then
    outcome := 'busy';
    return next;
    return;
  end if;
  if batch_record.status in ('persisted', 'failed') then
    outcome := 'already_settled';
    return next;
    return;
  end if;
  if replay_record.fit_brief_id is null then
    outcome := 'brief_not_pinned';
    return next;
    return;
  end if;

  if p_repair_of_ai_run_id is not null then
    select run_row.* into repair_record
    from app.ai_runs as run_row
    where run_row.id = p_repair_of_ai_run_id
      and run_row.capability = 'autonomous_sourcing_fit_judge_replay'
      and run_row.input_manifest_json ->> 'batchId' = batch_record.id::text
    for update;
  end if;

  select member_row.* into member_record
  from app.autonomous_sourcing_judge_replay_results as member_row
  where member_row.replay_id = replay_record.id and member_row.batch_id = batch_record.id
  for update;
  if member_record.status <> 'pending' then
    update app.autonomous_sourcing_judge_replay_batches as batch_row set
      status = 'persisted',
      settled_at = begun_time,
      updated_at = begun_time
    where batch_row.id = batch_record.id;
    outcome := 'already_settled';
    return next;
    return;
  end if;

  -- The profile may no longer be judged: the Company withdrew training use, the snapshot was redacted
  -- or the person is suppressed, checked now and never trusted from the request.
  select case
      when not private.company_training_use_allowed_at(role_row.company_id, member_record.decided_at)
        or not private.company_training_use_allowed_at(role_row.company_id, replay_record.created_at)
        or not private.company_training_use_allowed_at(role_row.company_id, consent_time)
        then 'consent_withdrawn'
      when snapshot_row.profile_redacted_at is not null then 'profile_redacted'
      when private.find_person_suppression(role_row.company_id, source_row.person_id)
        is not null then 'suppressed'
    end
  into skip_why
  from app.autonomous_sourcing_results as source_row
  join app.roles as role_row on role_row.id = source_row.role_id
  join app.person_profile_snapshots as snapshot_row
    on snapshot_row.id = member_record.profile_snapshot_id
  where source_row.id = member_record.result_id and source_row.role_id = member_record.role_id;
  if skip_why is not null then
    update app.autonomous_sourcing_judge_replay_results as result_row set
      status = 'skipped',
      skip_reason = skip_why,
      settled_at = begun_time
    where result_row.id = member_record.id;
    update app.autonomous_sourcing_judge_replay_batches as batch_row set
      status = 'persisted',
      settled_at = begun_time,
      updated_at = begun_time
    where batch_row.id = batch_record.id;
    outcome := 'skipped';
    return next;
    return;
  end if;

  if p_repair_of_ai_run_id is null then
    if batch_record.attempt_count >= 2 then
      outcome := 'already_settled';
      return next;
      return;
    end if;
    next_attempt := batch_record.attempt_count + 1;
    next_turn := 1;
  else
    if repair_record.id is null
      or repair_record.status <> 'succeeded'::app.work_status
      or batch_record.attempt_count < 1
      or (repair_record.input_manifest_json ->> 'attemptNumber')::integer
        is distinct from batch_record.attempt_count::integer
      or (repair_record.input_manifest_json ->> 'turn')::integer is distinct from 1
      or repair_record.output_json is null
      or not (repair_record.output_json ? 'repairRejections')
      or exists (
        select 1 from app.ai_runs as next_run
        where next_run.capability = 'autonomous_sourcing_fit_judge_replay'
          and next_run.idempotency_key = 'autonomous-sourcing-fit-judge-replay:'
            || replay_record.id::text || ':' || batch_record.id::text || ':'
            || (((batch_record.attempt_count - 1) * 2 + 2))::text)
    then
      outcome := 'repair_unavailable';
      return next;
      return;
    end if;
    next_attempt := batch_record.attempt_count;
    next_turn := 2;
  end if;
  call_number := (next_attempt - 1) * 2 + next_turn;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = replay_record.prompt_version_id
    and prompt_row.capability = 'autonomous_sourcing_fit_judge'
    and prompt_row.retired_at is null;
  if prompt_record.id is null then
    outcome := 'prompt_unavailable';
    return next;
    return;
  end if;

  -- A claimed batch is paid for before its cost is recorded, so each one holds the reserve against the cap.
  select pg_catalog.count(*) * reserve into claimed_reserved
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  where batch_row.replay_id = replay_record.id and batch_row.status = 'claimed';
  if replay_record.cost_micro_usd + claimed_reserved + reserve
    > replay_record.cost_cap_micro_usd then
    outcome := 'cost_cap_reached';
    return next;
    return;
  end if;

  select brief_row.brief_json into brief_value
  from app.autonomous_sourcing_briefs as brief_row
  where brief_row.id = replay_record.fit_brief_id and brief_row.role_id = replay_record.role_id;
  if brief_value is null then
    outcome := 'not_found';
    return next;
    return;
  end if;
  select snapshot_row.* into snapshot_record
  from app.person_profile_snapshots as snapshot_row
  where snapshot_row.id = member_record.profile_snapshot_id;
  select source_row.role_persona_version_id into persona_version
  from app.autonomous_sourcing_results as source_row
  where source_row.id = member_record.result_id;
  persona_value := private.autonomous_sourcing_fit_judge_replay_persona_json(member_record.result_id);
  select learnings_row.lines_json into lines_value
  from private.autonomous_sourcing_judge_learnings(
    batch_record.role_id, batch_record.learnings_version_id) as learnings_row;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, started_at
  ) values (
    new_run_id, 'autonomous_sourcing_fit_judge_replay', prompt_record.id,
    prompt_record.provider, prompt_record.model_default,
    'processing'::app.work_status,
    'autonomous-sourcing-fit-judge-replay:' || replay_record.id::text || ':'
      || batch_record.id::text || ':' || call_number::text,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'replayId', replay_record.id,
      'batchId', batch_record.id,
      'attemptNumber', next_attempt,
      'turn', next_turn,
      'promptVersionId', prompt_record.id,
      'briefId', replay_record.fit_brief_id,
      'rolePersonaVersionId', persona_version,
      'learningsVersionId', batch_record.learnings_version_id,
      'projectionVersion', private.autonomous_sourcing_fit_judge_projection_version(),
      'resultId', member_record.result_id,
      'profileSnapshotId', snapshot_record.id,
      'repairOfAiRunId', p_repair_of_ai_run_id),
    begun_time
  );
  insert into app.ai_run_sources (
    ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
  ) values (
    new_run_id, 0, 'person_profile_snapshot', snapshot_record.id,
    snapshot_record.content_checksum, member_record.result_id::text
  );

  update app.autonomous_sourcing_judge_replay_batches as batch_row set
    status = 'claimed',
    attempt_count = next_attempt,
    current_ai_run_id = new_run_id,
    claim_token = new_batch_token,
    lease_expires_at = job_run_record.lease_expires_at,
    updated_at = begun_time
  where batch_row.id = batch_record.id;

  outcome := 'admitted';
  batch_claim_token := new_batch_token;
  ai_run_id := new_run_id;
  attempt_number := next_attempt;
  turn := next_turn;
  prompt_version_id := prompt_record.id;
  model := prompt_record.model_default;
  prompt_template := prompt_record.prompt_template;
  output_schema_json := prompt_record.output_schema_json;
  reasoning_effort := prompt_record.reasoning_effort;
  projection_version := private.autonomous_sourcing_fit_judge_projection_version();
  brief_id := replay_record.fit_brief_id;
  brief_json := brief_value;
  persona_version_id := persona_version;
  persona_json := persona_value;
  learnings_version_id := batch_record.learnings_version_id;
  learnings_json := coalesce(lines_value, '[]'::jsonb);
  examples_json := '[]'::jsonb;
  seniority_band_json := brief_value -> 'seniority' -> 'band';
  result_id := member_record.result_id;
  profile_snapshot_id := snapshot_record.id;
  profile_json := snapshot_record.profile_json;
  return next;
end
$function$;

comment on function private.begin_autonomous_sourcing_fit_judge_replay_batch(uuid, uuid, uuid, uuid) is
  'Worker door: admits one call for one decided profile of a fit replay, as the fit judge''s begin door admits one for a round, against the replay''s pinned brief and cost cap.';

-- Settles one call. A repair request leaves the profile pending and the batch ready for its second turn;
-- an answer is checked against the pinned brief before any write: exactly the brief's must-have keys,
-- only the brief's anti-patterns, a rank no larger than its nice-to-haves, the turn the call was admitted
-- as, and a verdict the rules could have given. What is stored is the reading and its basis for each
-- must-have, the hit keys, the verdicts, the turns, the rank and the confidence, and never a quote or a
-- line of text. A call is charged when it settles, or at the reserve when it is interrupted.
create function private.settle_autonomous_sourcing_fit_judge_replay_batch(
  p_batch_id uuid,
  p_batch_claim_token uuid,
  p_ai_run_id uuid,
  p_kind text,
  p_row jsonb,
  p_repair_rejections jsonb,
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
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();
  batch_record app.autonomous_sourcing_judge_replay_batches%rowtype;
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  run_record app.ai_runs%rowtype;
  result_record app.autonomous_sourcing_judge_replay_results%rowtype;
  brief_value jsonb;
  manifest_turn integer;
  must_have_keys text[];
  brief_anti_pattern_keys text[];
  nice_to_have_count integer;
  row_must_have_keys text[];
  row_hit_keys text[];
  row_readings jsonb;
  row_status text;
  inferred_count integer;
  inferred_met_count integer;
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
    or p_kind is null or p_kind not in (
      'answered', 'repair_requested', 'provider_failed', 'judge_unavailable')
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or (p_kind = 'answered' and (
      p_row is null or pg_catalog.jsonb_typeof(p_row) <> 'object'
      or p_repair_rejections is not null or p_error_code is not null))
    or (p_kind = 'repair_requested' and (
      p_row is not null or p_error_code is not null or p_repair_rejections is null
      or not private.autonomous_sourcing_fit_repair_json_is_valid(p_repair_rejections)))
    or (p_kind in ('provider_failed', 'judge_unavailable') and (
      p_row is not null or p_repair_rejections is not null))
    or (p_kind = 'provider_failed' and (p_error_code is null or p_error_code not in (
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_permission_denied',
      'provider_rate_limited', 'provider_refused', 'provider_timeout',
      'provider_unavailable', 'provider_unknown_failure')))
    or (p_kind = 'judge_unavailable' and (p_error_code is null or p_error_code not in (
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_permission_denied')))
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
      null::text;
    return;
  end if;

  select batch_row.* into batch_record
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  where batch_row.id = p_batch_id;
  if batch_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer, null::integer,
      null::text;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = batch_record.replay_id
  for update;
  if replay_record.kind <> 'fit' then
    return query select 'not_found'::text, null::integer, null::integer, null::integer,
      null::text;
    return;
  end if;
  select batch_row.* into batch_record
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  where batch_row.id = p_batch_id
  for update;
  select run_row.* into run_record
  from app.ai_runs as run_row
  where run_row.id = p_ai_run_id
    and run_row.capability = 'autonomous_sourcing_fit_judge_replay'
    and run_row.input_manifest_json ->> 'batchId' = p_batch_id::text
  for update;
  if run_record.id is null then
    return query select 'not_found'::text, null::integer, null::integer, null::integer,
      null::text;
    return;
  end if;
  select result_row.* into result_record
  from app.autonomous_sourcing_judge_replay_results as result_row
  where result_row.replay_id = batch_record.replay_id and result_row.batch_id = batch_record.id
  for update;

  -- A call this door already settled is not charged or written again; one recovery interrupted wrote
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
    return query select 'stale'::text, null::integer, null::integer, null::integer,
      null::text;
    return;
  end if;
  if batch_record.status <> 'claimed'
    or batch_record.claim_token is distinct from p_batch_claim_token
    or batch_record.current_ai_run_id is distinct from p_ai_run_id then
    return query select 'stale'::text, null::integer, null::integer, null::integer,
      null::text;
    return;
  end if;

  manifest_turn := (run_record.input_manifest_json ->> 'turn')::integer;
  was_open := private.ai_run_is_open(p_ai_run_id);

  -- Only the first turn of an attempt may ask for a repair.
  if p_kind = 'repair_requested' and manifest_turn <> 1 then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
      null::text;
    return;
  end if;

  if p_kind = 'answered' then
    select brief_row.brief_json into brief_value
    from app.autonomous_sourcing_briefs as brief_row
    where brief_row.id = replay_record.fit_brief_id and brief_row.role_id = replay_record.role_id;
    select
      coalesce(pg_catalog.array_agg(item.entry ->> 'sourceKey'
        order by (item.entry ->> 'sourceKey') collate pg_catalog."C"), array[]::text[])
    into must_have_keys
    from pg_catalog.jsonb_array_elements(brief_value -> 'mustHaves') as item(entry);
    select coalesce(pg_catalog.array_agg(item.entry ->> 'sourceKey'), array[]::text[])
    into brief_anti_pattern_keys
    from pg_catalog.jsonb_array_elements(brief_value -> 'antiPatterns') as item(entry);
    nice_to_have_count := pg_catalog.jsonb_array_length(brief_value -> 'niceToHaves');

    row_status := p_row ->> 'status';
    if coalesce(
      brief_value is null or result_record.id is null or result_record.status <> 'pending'
      or row_status is null or row_status not in ('judged', 'invalid')
      or pg_catalog.jsonb_typeof(p_row -> 'resultId') <> 'string'
      or (p_row ->> 'resultId') is distinct from result_record.result_id::text
      or (p_row -> 'turns') is distinct from pg_catalog.to_jsonb(manifest_turn), true)
    then
      return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
        null::text;
      return;
    end if;

    if manifest_turn = 2 then
      -- The repair turn follows a first turn whose run holds the rejections it was asked to fix.
      if not exists (
        select 1 from app.ai_runs as repair_row
        where repair_row.id = (run_record.input_manifest_json ->> 'repairOfAiRunId')::uuid
          and repair_row.capability = 'autonomous_sourcing_fit_judge_replay'
          and repair_row.output_json ? 'repairRejections'
      ) then
        return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
          null::text;
        return;
      end if;
    end if;

    if row_status = 'judged' then
      if coalesce((select pg_catalog.array_agg(entry_key.key order by entry_key.key collate pg_catalog."C")
          from pg_catalog.jsonb_object_keys(p_row) as entry_key(key))
          is distinct from array['antiPatternHitKeys', 'confidence', 'fitRank', 'modelVerdict',
            'mustHaves', 'resultId', 'status', 'turns', 'verdict']::text[]
        or pg_catalog.jsonb_typeof(p_row -> 'mustHaves') <> 'array'
        or pg_catalog.jsonb_typeof(p_row -> 'antiPatternHitKeys') <> 'array'
        or pg_catalog.jsonb_typeof(p_row -> 'confidence') <> 'string'
        or pg_catalog.jsonb_typeof(p_row -> 'modelVerdict') <> 'string'
        or pg_catalog.jsonb_typeof(p_row -> 'verdict') <> 'string'
        or pg_catalog.jsonb_typeof(p_row -> 'fitRank') <> 'number'
        or (p_row ->> 'confidence') not in ('high', 'medium', 'low')
        or (p_row ->> 'fitRank') !~ '^[0-9]{1,2}$'
        or exists (
          select 1 from pg_catalog.jsonb_array_elements(p_row -> 'antiPatternHitKeys') as hit(entry)
          where pg_catalog.jsonb_typeof(hit.entry) <> 'string')
        or exists (
          select 1 from pg_catalog.jsonb_array_elements(p_row -> 'mustHaves') as reading(entry)
          where not coalesce(
            pg_catalog.jsonb_typeof(reading.entry) = 'object'
            and (select pg_catalog.array_agg(entry_key.key order by entry_key.key collate pg_catalog."C")
              from pg_catalog.jsonb_object_keys(reading.entry) as entry_key(key))
              = array['basis', 'key', 'reading']::text[]
            and pg_catalog.jsonb_typeof(reading.entry -> 'key') = 'string'
            and pg_catalog.jsonb_typeof(reading.entry -> 'reading') = 'string'
            and pg_catalog.jsonb_typeof(reading.entry -> 'basis') = 'string'
            and (reading.entry ->> 'reading') in ('met', 'not_met', 'cant_tell')
            and (reading.entry ->> 'basis') in ('stated', 'inferred'), false)), true)
      then
        return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
          null::text;
        return;
      end if;
      select coalesce(pg_catalog.array_agg(reading.entry ->> 'key'
          order by (reading.entry ->> 'key') collate pg_catalog."C"), array[]::text[])
      into row_must_have_keys
      from pg_catalog.jsonb_array_elements(p_row -> 'mustHaves') as reading(entry);
      select coalesce(pg_catalog.array_agg(hit.entry #>> '{}'), array[]::text[])
      into row_hit_keys
      from pg_catalog.jsonb_array_elements(p_row -> 'antiPatternHitKeys') as hit(entry);
      -- A judgement answers every must-have of the brief once, and names only its anti-patterns.
      if row_must_have_keys is distinct from must_have_keys
        or not (row_hit_keys <@ brief_anti_pattern_keys)
        or (p_row ->> 'fitRank')::integer > nice_to_have_count
      then
        return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
          null::text;
        return;
      end if;
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'reading', reading.entry ->> 'reading', 'stableKey', reading.entry ->> 'key')
        order by reading.position), '[]'::jsonb),
        (pg_catalog.count(*) filter (where reading.entry ->> 'basis' = 'inferred'))::integer,
        (pg_catalog.count(*) filter (
          where reading.entry ->> 'basis' = 'inferred' and reading.entry ->> 'reading' = 'met'))::integer
      into row_readings, inferred_count, inferred_met_count
      from pg_catalog.jsonb_array_elements(p_row -> 'mustHaves')
        with ordinality as reading(entry, position);
      if not private.autonomous_sourcing_replay_verdict_is_bounded(
          row_readings, row_hit_keys, p_row ->> 'modelVerdict', p_row ->> 'verdict')
      then
        return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
          null::text;
        return;
      end if;
    else
      if coalesce((select pg_catalog.array_agg(entry_key.key order by entry_key.key collate pg_catalog."C")
          from pg_catalog.jsonb_object_keys(p_row) as entry_key(key))
          is distinct from array['invalidReason', 'resultId', 'status', 'turns']::text[]
        or pg_catalog.jsonb_typeof(p_row -> 'invalidReason') <> 'string'
        or (p_row ->> 'invalidReason') not in (
          'output_invalid', 'must_have_coverage', 'nice_to_have_coverage',
          'unknown_anti_pattern', 'protected_attribute'), true)
      then
        return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
          null::text;
        return;
      end if;
    end if;

    if row_status = 'judged' then
      update app.autonomous_sourcing_judge_replay_results as result_row set
        status = 'judged',
        replay_model_verdict = p_row ->> 'modelVerdict',
        replay_verdict = p_row ->> 'verdict',
        readings_json = row_readings,
        anti_pattern_keys = row_hit_keys,
        invalid_reason = null,
        attempt = batch_record.attempt_count,
        ai_run_id = p_ai_run_id,
        fit_turns = manifest_turn,
        fit_inferred_count = inferred_count,
        fit_inferred_met_count = inferred_met_count,
        fit_rank = (p_row ->> 'fitRank')::smallint,
        fit_confidence = p_row ->> 'confidence',
        settled_at = settled_time
      where result_row.id = result_record.id;
      n_judged := 1;
    elsif batch_record.attempt_count >= 2 then
      update app.autonomous_sourcing_judge_replay_results as result_row set
        status = 'invalid',
        invalid_reason = p_row ->> 'invalidReason',
        attempt = batch_record.attempt_count,
        ai_run_id = p_ai_run_id,
        fit_turns = manifest_turn,
        settled_at = settled_time
      where result_row.id = result_record.id;
      n_invalid := 1;
    else
      -- The first invalid answer keeps the profile pending, with its reason, for the second attempt.
      update app.autonomous_sourcing_judge_replay_results as result_row set
        invalid_reason = p_row ->> 'invalidReason',
        attempt = batch_record.attempt_count,
        ai_run_id = p_ai_run_id,
        fit_turns = manifest_turn
      where result_row.id = result_record.id;
    end if;
  end if;

  -- The second attempt is the last: whatever still waits is closed. A judge that was never reached (not
  -- configured, refused, no credit) used no attempt on the profile, and a repair turn is still to come,
  -- so neither ends the attempts.
  if batch_record.attempt_count >= 2 and p_kind in ('answered', 'provider_failed') then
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

  run_error_code := case p_kind when 'answered' then null when 'repair_requested' then null
    else p_error_code end;
  update app.ai_runs as run_row set
    status = case when p_kind in ('answered', 'repair_requested')
      then 'succeeded'::app.work_status else 'failed'::app.work_status end,
    error_code = run_error_code,
    output_json = case when p_kind = 'repair_requested'
      then pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'repairRejections', p_repair_rejections) end,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    completed_at = settled_time
  where run_row.id = p_ai_run_id;

  charged := case
    when p_ai_cost_calculation_status = 'calculated' then p_ai_cost_micro_usd
    when p_kind = 'judge_unavailable' then 0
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

comment on function private.settle_autonomous_sourcing_fit_judge_replay_batch(uuid, uuid, uuid, text, jsonb, jsonb, text, integer, integer, bigint, text) is
  'Worker door: settles one call of a fit replay. Stores readings with their basis, hit keys, verdicts, turns, rank and confidence only, after checking them against the pinned brief and the verdict rules.';

-- Ends a fit replay under the claim, with the reason it stopped.
create function private.finalize_autonomous_sourcing_fit_judge_replay(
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
      'cost_cap_reached', 'prompt_unavailable', 'judge_unavailable', 'rounds_exhausted',
      'brief_not_ready'))
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer,
      null::integer;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id
  for update;
  if replay_record.id is null or replay_record.kind <> 'fit' then
    return query select 'not_found'::text, null::integer, null::integer, null::integer,
      null::integer;
    return;
  end if;
  select job_row.* into job_run_record
  from app.job_runs as job_row
  where job_row.id = replay_record.job_run_id
    and job_row.job_type = 'replay-autonomous-sourcing-fit-judgement-v1'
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
  if job_run_record.id is null
    or replay_record.status <> 'judging'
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

comment on function private.finalize_autonomous_sourcing_fit_judge_replay(uuid, uuid, text) is
  'Worker door: ends a fit replay under the claim with its stop reason, closing what was not reached.';

-- ---------------------------------------------------------------------------
-- 7. The report
-- ---------------------------------------------------------------------------

-- The fit figures the batch judge's report door does not hold, from counts alone: the brief the replay
-- pinned and how many judged results were decided under another Role Brain version, the turns of the
-- answers, inferred readings by verdict and decision, invalid answers by reason and decision, and the
-- cost of a profile. With a second replay it also states the decisions both judged, as the batch
-- judge's verdict beside the fit verdict beside the Lead's decision. Locks nothing and writes nothing.
create function private.read_autonomous_sourcing_fit_judge_replay_report(
  p_replay_id uuid,
  p_compare_replay_id uuid
)
returns table (
  outcome text,
  fit_json jsonb,
  comparison_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  replay_record app.autonomous_sourcing_judge_replays%rowtype;
  compare_record app.autonomous_sourcing_judge_replays%rowtype;
  brief_record app.autonomous_sourcing_briefs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  fit_value jsonb;
  comparison_value jsonb := null;
  n_calls integer;
  n_unpriced integer;
begin
  if p_replay_id is null then
    return query select 'not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;
  select replay_row.* into replay_record
  from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = p_replay_id;
  if replay_record.id is null or replay_record.kind <> 'fit' then
    return query select 'not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if p_compare_replay_id is not null then
    select replay_row.* into compare_record
    from app.autonomous_sourcing_judge_replays as replay_row
    where replay_row.id = p_compare_replay_id;
    if compare_record.id is null or compare_record.kind <> 'prompt'
      or compare_record.status <> 'completed'
      or (compare_record.role_id is not null
        and compare_record.role_id is distinct from replay_record.role_id)
    then
      return query select 'compare_not_found'::text, null::jsonb, null::jsonb;
      return;
    end if;
  end if;

  select brief_row.* into brief_record
  from app.autonomous_sourcing_briefs as brief_row
  where brief_row.id = replay_record.fit_brief_id and brief_row.role_id = replay_record.role_id;
  policy_record := private.current_autonomous_sourcing_policy();
  select
    (pg_catalog.count(*))::integer,
    (pg_catalog.count(*) filter (
      where run_row.cost_calculation_status is distinct from 'calculated'))::integer
  into n_calls, n_unpriced
  from app.ai_runs as run_row
  where run_row.capability = 'autonomous_sourcing_fit_judge_replay'
    and run_row.idempotency_key like
      ('autonomous-sourcing-fit-judge-replay:' || replay_record.id::text || ':%');

  select pg_catalog.jsonb_build_object(
    'briefId', replay_record.fit_brief_id,
    'briefRoleBrainVersionId', brief_record.role_brain_version_id,
    'brainChanged', (
      select (pg_catalog.count(*))::integer
      from app.autonomous_sourcing_judge_replay_results as result_row
      where result_row.replay_id = replay_record.id and result_row.status = 'judged'
        and result_row.role_brain_version_id is distinct from brief_record.role_brain_version_id),
    'turns', (
      select pg_catalog.jsonb_build_object(
        'one', (pg_catalog.count(*) filter (where result_row.fit_turns = 1)),
        'two', (pg_catalog.count(*) filter (where result_row.fit_turns = 2)))
      from app.autonomous_sourcing_judge_replay_results as result_row
      where result_row.replay_id = replay_record.id
        and result_row.status in ('judged', 'invalid')),
    'inferred', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'replay', cell.replay_verdict,
          'human', cell.human_decision,
          'withInferredMet', cell.with_inferred_met,
          'count', cell.result_count,
          'withInferred', cell.with_inferred,
          'inferredReadings', cell.inferred_readings,
          'mustHaveReadings', cell.must_have_readings)
        order by cell.replay_verdict, cell.human_decision, cell.with_inferred_met), '[]'::jsonb)
      from (
        select result_row.replay_verdict, result_row.human_decision,
          result_row.fit_inferred_met_count > 0 as with_inferred_met,
          (pg_catalog.count(*))::integer as result_count,
          (pg_catalog.count(*) filter (where result_row.fit_inferred_count > 0))::integer
            as with_inferred,
          (pg_catalog.sum(result_row.fit_inferred_count))::integer as inferred_readings,
          (pg_catalog.sum(pg_catalog.jsonb_array_length(result_row.readings_json)))::integer
            as must_have_readings
        from app.autonomous_sourcing_judge_replay_results as result_row
        where result_row.replay_id = replay_record.id and result_row.status = 'judged'
        group by 1, 2, 3
      ) as cell),
    'invalid', pg_catalog.jsonb_build_object(
      'byReason', (
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'reason', reason_row.invalid_reason, 'count', reason_row.reason_count)
          order by reason_row.invalid_reason), '[]'::jsonb)
        from (
          select result_row.invalid_reason, (pg_catalog.count(*))::integer as reason_count
          from app.autonomous_sourcing_judge_replay_results as result_row
          where result_row.replay_id = replay_record.id and result_row.status = 'invalid'
          group by 1
        ) as reason_row),
      'approved', (
        select (pg_catalog.count(*))::integer
        from app.autonomous_sourcing_judge_replay_results as result_row
        where result_row.replay_id = replay_record.id and result_row.status = 'invalid'
          and result_row.human_decision = 'approved'),
      'rejected', (
        select (pg_catalog.count(*))::integer
        from app.autonomous_sourcing_judge_replay_results as result_row
        where result_row.replay_id = replay_record.id and result_row.status = 'invalid'
          and result_row.human_decision = 'rejected')),
    'cost', (
      select pg_catalog.jsonb_build_object(
        'profiles', (pg_catalog.count(*))::integer,
        'totalMicroUsd', replay_record.cost_micro_usd,
        'averageMicroUsd', case when pg_catalog.count(*) = 0 then null
          else (pg_catalog.sum(batch_row.cost_micro_usd) / pg_catalog.count(*))::bigint end,
        'p90MicroUsd', pg_catalog.percentile_disc(0.9)
          within group (order by batch_row.cost_micro_usd),
        'maxMicroUsd', pg_catalog.max(batch_row.cost_micro_usd),
        'calls', n_calls,
        'unpricedCalls', n_unpriced,
        'judgedPerCycleMax', policy_record.judged_per_cycle_max,
        'cycleCapMicroUsd', policy_record.cycle_cap_micro_usd)
      from app.autonomous_sourcing_judge_replay_batches as batch_row
      where batch_row.replay_id = replay_record.id and batch_row.attempt_count >= 1))
  into fit_value;

  if p_compare_replay_id is not null then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'population', cell.population,
        'prompt', cell.prompt_verdict,
        'fit', cell.fit_verdict,
        'human', cell.human_decision,
        'count', cell.cell_count)
      order by cell.population, cell.prompt_verdict, cell.fit_verdict, cell.human_decision),
      '[]'::jsonb)
    into comparison_value
    from (
      select
        case when fit_result.reject_sample then 'sample' else 'queue' end as population,
        prompt_result.replay_verdict as prompt_verdict,
        fit_result.replay_verdict as fit_verdict,
        fit_result.human_decision,
        (pg_catalog.count(*))::integer as cell_count
      from app.autonomous_sourcing_judge_replay_results as fit_result
      join app.autonomous_sourcing_judge_replay_results as prompt_result
        on prompt_result.replay_id = compare_record.id
        and prompt_result.result_id = fit_result.result_id
        and prompt_result.decision_id = fit_result.decision_id
        and prompt_result.status = 'judged'
      where fit_result.replay_id = replay_record.id and fit_result.status = 'judged'
      group by 1, 2, 3, 4
    ) as cell;
  end if;

  return query select 'loaded'::text, fit_value, comparison_value;
end
$function$;

comment on function private.read_autonomous_sourcing_fit_judge_replay_report(uuid, uuid) is
  'Release operator door: the figures a fit replay adds to the judge replay report, from counts alone, and the cross cube with a completed batch judge replay of the same Role.';

-- ---------------------------------------------------------------------------
-- 8. The replay line of the outcome metrics now counts a fit replay's calls
-- ---------------------------------------------------------------------------

-- A fit replay's batches belong to its Role like any replay's. Its calls are found by their deterministic
-- keys: charged is what the batches were charged, known is the calculated costs of the calls, and every
-- call that did not settle as a calculated cost is unknown. The batch judge's arm is unchanged but for
-- leaving a fit replay to its own arm, since a fit replay's calls are a different capability and more
-- than one for each attempt; the learning arm is unchanged. Nothing here is part of a cycle's cost, a
-- judgement batch, the Role's month spend or the cap. Same signature and result shape.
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
      and replay_row.kind <> 'fit'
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
    union all
    select batch_row.replay_id,
      batch_row.cost_micro_usd,
      call.known_micro_usd,
      call.calculated_count,
      call.call_count
    from app.autonomous_sourcing_judge_replay_batches as batch_row
    join app.autonomous_sourcing_judge_replays as replay_row on replay_row.id = batch_row.replay_id
    cross join lateral (
      select
        coalesce(pg_catalog.sum(run_row.cost_micro_usd) filter (
          where run_row.cost_calculation_status = 'calculated'), 0)::bigint as known_micro_usd,
        (pg_catalog.count(*) filter (
          where run_row.cost_calculation_status = 'calculated'))::integer as calculated_count,
        (pg_catalog.count(*))::integer as call_count
      from app.ai_runs as run_row
      where run_row.capability = 'autonomous_sourcing_fit_judge_replay'
        and run_row.idempotency_key like
          ('autonomous-sourcing-fit-judge-replay:' || batch_row.replay_id::text || ':'
            || batch_row.id::text || ':%')
    ) as call
    where replay_row.kind = 'fit'
      and batch_row.role_id = p_role_id
      and (p_from is null or replay_row.created_at > p_from)
      and replay_row.created_at <= p_to
  ) as spend;
$function$;

-- ---------------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function private.autonomous_sourcing_fit_judge_replay_eligible(uuid, timestamp with time zone)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_fit_judge_replay_persona_json(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.request_autonomous_sourcing_fit_judge_replay(uuid, uuid, uuid, uuid, integer, bigint, integer, uuid, uuid, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.read_autonomous_sourcing_fit_judge_replay_report(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.claim_autonomous_sourcing_fit_judge_replay(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.pin_autonomous_sourcing_fit_judge_replay_brief(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.begin_autonomous_sourcing_fit_judge_replay_batch(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.settle_autonomous_sourcing_fit_judge_replay_batch(uuid, uuid, uuid, text, jsonb, jsonb, text, integer, integer, bigint, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.finalize_autonomous_sourcing_fit_judge_replay(uuid, uuid, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function private.request_autonomous_sourcing_fit_judge_replay(uuid, uuid, uuid, uuid, integer, bigint, integer, uuid, uuid, boolean)
to provena_release_operator;
grant execute on function private.read_autonomous_sourcing_fit_judge_replay_report(uuid, uuid)
to provena_release_operator;
grant execute on function private.claim_autonomous_sourcing_fit_judge_replay(uuid)
to provena_worker;
grant execute on function private.pin_autonomous_sourcing_fit_judge_replay_brief(uuid, uuid, uuid)
to provena_worker;
grant execute on function private.begin_autonomous_sourcing_fit_judge_replay_batch(uuid, uuid, uuid, uuid)
to provena_worker;
grant execute on function private.settle_autonomous_sourcing_fit_judge_replay_batch(uuid, uuid, uuid, text, jsonb, jsonb, text, integer, integer, bigint, text)
to provena_worker;
grant execute on function private.finalize_autonomous_sourcing_fit_judge_replay(uuid, uuid, text)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 10. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door text;
  helper text;
  constraint_name text;
begin
  foreach constraint_name in array array[
    'autonomous_sourcing_judge_replays_kind_check',
    'autonomous_sourcing_judge_replays_kind_shape_check',
    'autonomous_sourcing_judge_replays_stop_reason_check',
    'autonomous_sourcing_judge_replays_fit_brief_check',
    'autonomous_sourcing_judge_replay_results_fit_check',
    'autonomous_sourcing_judge_replay_results_invalid_reason_check',
    'job_runs_autonomous_sourcing_fit_judge_replay_shape_check']
  loop
    if (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
        where constraint_row.conname = constraint_name and constraint_row.convalidated
          and pg_catalog.length(constraint_row.conname) < 64) <> 1 then
      raise exception 'A fit judge replay check is missing or not validated: %', constraint_name;
    end if;
  end loop;

  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    cross join (values
      ('private.request_autonomous_sourcing_fit_judge_replay(uuid,uuid,uuid,uuid,integer,bigint,integer,uuid,uuid,boolean)'),
      ('private.read_autonomous_sourcing_fit_judge_replay_report(uuid,uuid)')
    ) as doors(signature)
    where pg_catalog.has_function_privilege(runtime_role.role_name, doors.signature, 'EXECUTE')
  ) then
    raise exception 'A fit judge replay operator door is callable by a role other than the release operator.';
  end if;
  if exists (
    select 1
    from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    cross join (values
      ('private.claim_autonomous_sourcing_fit_judge_replay(uuid)'),
      ('private.pin_autonomous_sourcing_fit_judge_replay_brief(uuid,uuid,uuid)'),
      ('private.begin_autonomous_sourcing_fit_judge_replay_batch(uuid,uuid,uuid,uuid)'),
      ('private.settle_autonomous_sourcing_fit_judge_replay_batch(uuid,uuid,uuid,text,jsonb,jsonb,text,integer,integer,bigint,text)'),
      ('private.finalize_autonomous_sourcing_fit_judge_replay(uuid,uuid,text)')
    ) as doors(signature)
    where pg_catalog.has_function_privilege(runtime_role.role_name, doors.signature, 'EXECUTE')
  ) then
    raise exception 'A fit judge replay worker door is callable by a role other than the worker runtime.';
  end if;
  foreach door in array array[
    'private.request_autonomous_sourcing_fit_judge_replay(uuid,uuid,uuid,uuid,integer,bigint,integer,uuid,uuid,boolean)',
    'private.read_autonomous_sourcing_fit_judge_replay_report(uuid,uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_release_operator', door, 'EXECUTE') then
      raise exception 'The release operator cannot call a fit judge replay door: %', door;
    end if;
  end loop;
  foreach door in array array[
    'private.claim_autonomous_sourcing_fit_judge_replay(uuid)',
    'private.pin_autonomous_sourcing_fit_judge_replay_brief(uuid,uuid,uuid)',
    'private.begin_autonomous_sourcing_fit_judge_replay_batch(uuid,uuid,uuid,uuid)',
    'private.settle_autonomous_sourcing_fit_judge_replay_batch(uuid,uuid,uuid,text,jsonb,jsonb,text,integer,integer,bigint,text)',
    'private.finalize_autonomous_sourcing_fit_judge_replay(uuid,uuid,text)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'The worker runtime cannot call a fit judge replay door: %', door;
    end if;
  end loop;

  foreach helper in array array[
    'private.autonomous_sourcing_fit_judge_replay_eligible(uuid,timestamp with time zone)',
    'private.autonomous_sourcing_fit_judge_replay_persona_json(uuid)',
    'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A fit judge replay helper is callable by a runtime role: %', helper;
    end if;
  end loop;

  -- The batch judge's doors are untouched, and the replaced spend helper keeps every arm it had.
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.claim_autonomous_sourcing_judge_replay(uuid)'::pg_catalog.regprocedure),
      'fit_judge_replay') <> 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.begin_autonomous_sourcing_judge_replay_batch(uuid,uuid,uuid)'::pg_catalog.regprocedure),
      'fit_judge_replay') <> 0
  then
    raise exception 'A batch judge replay door reads the fit replay.';
  end if;
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)'::pg_catalog.regprocedure),
      'autonomous_sourcing_judgement_replay') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)'::pg_catalog.regprocedure),
      'autonomous_sourcing_learning_replay') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)'::pg_catalog.regprocedure),
      'autonomous_sourcing_fit_judge_replay') = 0
  then
    raise exception 'The replay spend does not hold all three arms.';
  end if;

  -- Every row of every kind still satisfies the widened checks.
  if exists (
    select 1 from app.autonomous_sourcing_judge_replays as replay_row
    where replay_row.kind not in ('prompt', 'learning', 'fit')
  ) then
    raise exception 'A judge replay holds an unknown kind.';
  end if;
end
$check$;

-- Additive for a deployed build: two nullable columns and five nullable ones, checks widened with the old
-- branches unchanged, one check on a job type no deployed build writes, new doors and helpers nothing
-- deployed calls, and one replaced helper with the same signature and result shape that only the outcome
-- metrics door reads. The worker minimum moves to this revision with the worker that calls the new doors;
-- the web build calls nothing new, so the ledger floor and the web minimum stay where they were.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130105750', '20261130074140', null);

reset search_path;
reset role;

commit;
