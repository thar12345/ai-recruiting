begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-510: cut judgement batches by input length, not by row count.
--
-- Prompt v3 sends each Exa profile's scrubbed text (up to 4,000 characters)
-- and its employer description (up to 1,000), so a fixed 25-row batch can
-- carry about 125,000 characters in one provider call. The batch table is the
-- durable authority for batch membership (begin_sourcing_judgement_batch reads
-- original_result_ids), so the cut stays in SQL: a pure helper plans the
-- batches and begin_sourcing_run_evaluation_unchecked stores them. Claims,
-- leases, the three-attempt budget and the per-attempt idempotency key are
-- not touched, and neither are the prompt, the output schema or the model.
--
-- The door passes a 32,000-character budget (about 8,000 tokens) and the
-- table's 25-row cap. A Crust row is estimated at 600 characters, so 25 of
-- them stay under the budget and a Crust run still cuts at 25 rows. An Exa row
-- adds its profileText and a flat 1,000-character allowance for the employer
-- description the evaluation reads for every Exa row.
--
-- The replaced door body is the 20260930 definition plus the Exa judging-turn
-- write that 20261031000400 patched into it. It cuts batches once per job.
--
-- The worker now runs up to four batches of an evaluation at a time (step
-- concurrency 4 per Role), so two evaluations of one Role can settle together.
-- The settle door takes a per-Role advisory lock before admission, below.
-- ---------------------------------------------------------------------------

create function private.plan_sourcing_judgement_batches(
  p_run_id uuid,
  p_eligibility text,
  p_character_budget integer,
  p_row_cap integer
)
returns table (result_id uuid, batch_index integer)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  structured_allowance constant integer := 600;
  employer_description_allowance constant integer := 1000;
  cohort_row record;
  current_batch integer := 0;
  current_rows integer := 0;
  current_characters integer := 0;
  row_characters integer;
begin
  if p_character_budget is null or p_character_budget < 1
    or p_row_cap is null or p_row_cap < 1 or p_row_cap > 25 then
    raise exception using errcode = '22023', message = 'invalid_sourcing_batch_budget';
  end if;

  for cohort_row in
    select rr.id,
      structured_allowance + case
        when ps.profile_json ->> 'schemaVersion' = '5'
          then employer_description_allowance else 0
      end + coalesce(pg_catalog.length(ps.profile_json ->> 'profileText'), 0)
        as estimated_characters
    from app.sourcing_run_results rr
    left join app.person_profile_snapshots ps on ps.id = rr.profile_snapshot_id
    where rr.sourcing_run_id = p_run_id
      and rr.eligibility = p_eligibility
    order by rr.provider_rank, rr.id
  loop
    row_characters := cohort_row.estimated_characters;
    if current_rows > 0
      and (current_rows >= p_row_cap
        or current_characters + row_characters > p_character_budget) then
      current_batch := current_batch + 1;
      current_rows := 0;
      current_characters := 0;
    end if;
    result_id := cohort_row.id;
    batch_index := current_batch;
    current_rows := current_rows + 1;
    current_characters := current_characters + row_characters;
    return next;
  end loop;
end
$function$;

comment on function private.plan_sourcing_judgement_batches(uuid, text, integer, integer) is
  'PRO-510. Internal helper of begin_sourcing_run_evaluation_unchecked, no grant. Assigns a run''s cohort rows of one eligibility, in provider_rank then id order, to contiguous batches: a batch closes when the next row would push its estimated input past p_character_budget or when it holds p_row_cap rows. A row estimates 600 characters of structure, plus its profileText length, plus a flat 1,000-character employer-description allowance when its profile is an Exa one (schemaVersion 5), because the evaluation reads a current-employer description for every Exa row. A single row over the budget gets its own batch, so no row is dropped.';

revoke all privileges on function private.plan_sourcing_judgement_batches(uuid, text, integer, integer)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

create or replace function private.begin_sourcing_run_evaluation_unchecked(p_job_id uuid)
returns table (outcome text, run_id uuid, batch_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  version_record app.strategy_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  cohort_count integer;
  is_checklist boolean;
begin
  select j.* into job_record from app.job_runs j
    where j.id = p_job_id and j.job_type = 'evaluate-sourcing-run-v1'
      and j.subject_type = 'sourcing_run' for update;
  if job_record.id is null then
    return query select 'not_found'::text, null::uuid, null::integer; return;
  end if;
  if job_record.status in ('succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status) then
    return query select 'already_settled'::text, job_record.subject_id, null::integer;
    return;
  end if;
  select sr.* into run_record from app.sourcing_runs sr
    where sr.id = job_record.subject_id for update;
  if run_record.id is null or run_record.status <> 'evaluating'::app.run_status
    or exists (select 1 from app.job_runs successor
      where successor.job_type = 'evaluate-sourcing-run-v1'
        and successor.subject_id = job_record.subject_id
        and successor.attempt_number > job_record.attempt_number) then
    return query select 'stale'::text, job_record.subject_id, null::integer; return;
  end if;

  select sv.* into version_record from app.strategy_versions sv
    where sv.id = run_record.strategy_version_id;
  is_checklist := coalesce(version_record.filters_json ->> 'kind' = 'checklist', false);

  insert into app.strategy_criteria (
    strategy_version_id, criterion_key, label, description, effect,
    weight_label, weight, ordinal
  )
  select run_record.strategy_version_id, criterion.criterion_key,
    criterion.text_value, criterion.text_value,
    case criterion.role when 'requirement' then 'hard_exclude' else 'positive' end,
    criterion.weight_label, criterion.weight, criterion.ordinal
  from private.sourcing_version_judgement_criteria(run_record.strategy_version_id) criterion
  on conflict (strategy_version_id, criterion_key) do nothing;

  if job_record.input_json ->> 'promptVersionId' is null then
    select p.* into prompt_record from app.ai_prompt_versions p
      where p.capability = 'sourcing_profile_judgement'
        and p.activated_at is not null and p.retired_at is null
      order by p.version_number desc limit 1;
    if prompt_record.id is not null then
      update app.job_runs j set input_json = j.input_json ||
        pg_catalog.jsonb_build_object('promptVersionId', prompt_record.id,
          'model', prompt_record.model_default)
      where j.id = p_job_id;
    end if;
  end if;

  -- Batches are cut once. A begin that runs again for the same job (a retried
  -- step, or one that straddles a deploy of this cut) keeps the batches it has:
  -- a second cut could insert higher indexes that overlap an earlier batch.
  if not exists (select 1 from app.sourcing_judgement_batches b
    where b.evaluation_job_id = p_job_id) then
    insert into app.sourcing_judgement_batches (
      evaluation_job_id, batch_index, run_id, original_result_ids
    )
    select p_job_id, plan.batch_index, run_record.id,
      pg_catalog.array_agg(plan.result_id order by rr.provider_rank, rr.id)
    from private.plan_sourcing_judgement_batches(
      run_record.id,
      case when is_checklist then 'awaiting_judgement' else 'eligible' end,
      32000, 25
    ) plan
    join app.sourcing_run_results rr on rr.id = plan.result_id
    group by plan.batch_index
    on conflict (evaluation_job_id, batch_index) do nothing;
  end if;
  select pg_catalog.count(*)::integer into cohort_count
    from app.sourcing_judgement_batches b where b.evaluation_job_id = p_job_id;
  update app.job_runs j set status = 'processing'::app.work_status,
    started_at = coalesce(j.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    execution_attempt_count = j.execution_attempt_count + 1
  where j.id = p_job_id;
  if run_record.source::pg_catalog.text = 'exa_search' then
    perform private.write_sourcing_system_turn(
      run_record.id,
      pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'kind', 'run_status',
        'runId', run_record.id,
        'steps', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'code', 'judging',
          'detailCount', (
            select pg_catalog.count(*)::integer
            from app.sourcing_run_results as awaiting_row
            where awaiting_row.sourcing_run_id = run_record.id
              and awaiting_row.eligibility = 'awaiting_judgement'
          )
        ))
      ))
    );
  end if;
  return query select 'claimed'::text, run_record.id, cohort_count;
end
$function$;

comment on function private.begin_sourcing_run_evaluation_unchecked(uuid) is
  'F13 (PRO-263). Materializes the strategy criteria and claims the pending batches for this evaluation job. S6 (PRO-305): materializes both requirement and preference judgement criteria through private.sourcing_version_judgement_criteria, and cohorts a checklist run''s awaiting_judgement rows rather than its eligible ones. PRO-510: cuts the batches through private.plan_sourcing_judgement_batches by input length (32,000 characters, 25 rows) rather than a fixed 25 rows.';

-- Settles of one Role admit candidates one at a time. Two evaluations of a Role
-- (a LinkedIn import beside a search) can now settle together, and both may
-- admit the same person: open_candidacy checks, then inserts, so the second
-- insert would fail on the unique key and roll its whole settlement back. A
-- transaction advisory lock keyed on the Role, taken before the share locks,
-- runs the settles of one Role in turn. Settles are short database work; the
-- paid judge calls stay parallel. The body is patched in place so every
-- earlier patch of the door is kept.
do $patch_settle_role_lock$
declare
  definition text;
  marker text := $m$  select c.* into company_record from app.companies c join app.roles r
    on r.company_id=c.id where r.id=run_record.role_id for share of c;$m$;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid, integer, uuid, uuid, jsonb, jsonb, text, boolean, integer, integer, bigint, integer)'::pg_catalog.regprocedure
  ) into strict definition;
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, marker, '')))
    / pg_catalog.length(marker);
  if occurrences <> 1 then
    raise exception 'PRO-510: unexpected settle_sourcing_judgement_batch definition: found % occurrences of the company lock.',
      occurrences;
  end if;
  execute pg_catalog.replace(definition, marker,
    $r$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sourcing_judgement_settle:' || run_record.role_id::pg_catalog.text, 0));
$r$ || marker);
end
$patch_settle_role_lock$;

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.plan_sourcing_judgement_batches(uuid,text,integer,integer)') is null
    or pg_catalog.to_regprocedure(
       'private.begin_sourcing_run_evaluation_unchecked(uuid)') is null
    or pg_catalog.to_regprocedure(
       'private.begin_sourcing_judgement_batch(uuid,integer)') is null
    or pg_catalog.to_regprocedure(
       'private.write_sourcing_system_turn(uuid,jsonb)') is null
  then
    raise exception 'PRO-510: a judgement batch function this migration relies on is missing';
  end if;
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
       'private.begin_sourcing_run_evaluation_unchecked(uuid)'::pg_catalog.regprocedure),
       'write_sourcing_system_turn') = 0 then
    raise exception 'PRO-510: the evaluation door must keep recording the Exa judging turn';
  end if;
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
       'private.settle_sourcing_judgement_batch(uuid, integer, uuid, uuid, jsonb, jsonb, text, boolean, integer, integer, bigint, integer)'::pg_catalog.regprocedure),
       'sourcing_judgement_settle:') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
       'private.settle_sourcing_judgement_batch(uuid, integer, uuid, uuid, jsonb, jsonb, text, boolean, integer, integer, bigint, integer)'::pg_catalog.regprocedure),
       'not in (3, 4, 5, 6, 7)') = 0
  then
    raise exception 'PRO-510: the settle door must serialise per Role and keep its earlier patches';
  end if;
  if not pg_catalog.has_function_privilege('provena_worker',
       'private.begin_sourcing_run_evaluation(uuid)', 'execute') then
    raise exception 'PRO-510: the worker must keep EXECUTE on begin_sourcing_run_evaluation';
  end if;
  if pg_catalog.has_function_privilege('provena_worker',
       'private.plan_sourcing_judgement_batches(uuid,text,integer,integer)', 'execute')
    or pg_catalog.has_function_privilege('provena_web',
       'private.plan_sourcing_judgement_batches(uuid,text,integer,integer)', 'execute')
  then
    raise exception 'PRO-510: the batch planner must stay internal';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261104210300', '20261101021046', null);

reset search_path;
reset role;

commit;
