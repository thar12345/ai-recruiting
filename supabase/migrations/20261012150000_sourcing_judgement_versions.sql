begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-343: pin the judge's input projection and the checklist evaluator in the
-- judgement lineage.
--
-- A judgement run now records the version of the profile projection the model
-- saw (ai_runs.output_json.projectionVersion), and checklist evidence v6
-- records the version of the code evaluator that produced it
-- (evaluatorVersion), so a stored decision can be reproduced from its inputs.
--
-- settle_sourcing_judgement_batch gains a 12th argument, p_projection_version.
-- The 11-argument signature stays as a rolling-compatibility wrapper that
-- passes 1, the only projection any build that still calls it has used. The
-- settlement hash is unchanged, so an 11-argument replay of a 12-argument
-- settlement still reads as replayed.
--
-- The ledger floor moves to this revision: a build that predates v6 evidence
-- throws on a stored v6 row when it reads a results page, so the database must
-- refuse it at readiness instead of at a user's click.
-- ---------------------------------------------------------------------------

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261012150000', '20261012150000', null);

-- ---------------------------------------------------------------------------
-- 1. candidate_evaluations_kind_check: the checklist arm admits schemaVersion 6
--    and ties ai_run_id to a complete judgement on v3 to v6 evidence. A stored
--    v6 row must carry a positive evaluatorVersion; v1 to v5 rows predate it.
-- ---------------------------------------------------------------------------

alter table app.candidate_evaluations
  drop constraint candidate_evaluations_kind_check,
  add constraint candidate_evaluations_kind_check check (
    (
      evaluation_kind = 'judgement'
      and ai_run_id is not null
      and score is not null
      and tier is not null
      and (score >= 0 and score <= 100)
      and (tier >= 1 and tier <= 3)
      and thresholds_version = 1
      and btrim(ranking_reason) <> ''
      and checklist_evidence_json is null
    ) or (
      evaluation_kind = 'deterministic'
      and ai_run_id is null
      and score is not null
      and tier is not null
      and (score >= 0 and score <= 100)
      and (tier >= 1 and tier <= 3)
      and thresholds_version = 1
      and ranking_reason = 'signal_criteria_only'
      and checklist_evidence_json is null
    ) or (
      evaluation_kind = 'not_ranked'
      and ai_run_id is null
      and score is null
      and tier is null
      and thresholds_version = 1
      and ranking_reason = 'no_scorable_ranking_criteria'
      and checklist_evidence_json is null
    ) or (
      evaluation_kind = 'checklist'
      and (tier = any (array[1, 2]))
      and (score is null or (score >= 0 and score <= 100))
      and thresholds_version = 1
      and ranking_reason = case tier
        when 1 then 'checklist_match'
        else 'checklist_near_miss'
      end
      and checklist_evidence_json is not null
      and jsonb_typeof(checklist_evidence_json) = 'object'
      and ((checklist_evidence_json ->> 'schemaVersion')::integer = any (array[1, 2, 3, 4, 5, 6]))
      and octet_length(checklist_evidence_json::text) <= 16384
      and (ai_run_id is not null) = (
        (checklist_evidence_json ->> 'schemaVersion')::integer in (3, 4, 5, 6)
        and checklist_evidence_json -> 'judgement' ->> 'state' = 'complete'
      )
      and (
        (checklist_evidence_json ->> 'schemaVersion')::integer < 6
        or coalesce((checklist_evidence_json ->> 'evaluatorVersion')::integer, 0) >= 1
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 2. Column comments name the current version.
-- ---------------------------------------------------------------------------

comment on column app.candidate_evaluations.checklist_evidence_json is
  'S1 (PRO-300) v1 / S3 (PRO-302) v2 / S6 (PRO-305) v3 / T1 (PRO-308) v4 / M1 (PRO-316) v5 / PRO-343 v6: closed-shape, data-only per-requirement evidence for a checklist evaluation (evaluation_kind = ''checklist'') -- null for every other kind. v2 adds growthPctPerYear/growthMeasured/definitionId, v3 a per-requirement judgement and a top-level judgement.state, v4 the age, graduation, gender and company stage/size figures (all null until the tickets that compute them land), v5 the funding round date (companyRoundOn, null until the ticket that computes it lands), v6 the version of the code evaluator that produced the evidence (evaluatorVersion, a positive integer on every stored v6 row). Nothing writes v1 to v5 any more. Immutable, like every other evaluation column; a re-score is a new run/result, never an in-place edit.';

comment on column app.sourcing_run_results.code_checklist_evidence_json is
  'S6 (PRO-305). An awaiting_judgement row''s own staged code evidence (schemaVersion 6, judgement.state "none"; a row staged before PRO-343 is schemaVersion 3 to 5 and is upgraded when read back), read back by settle_sourcing_judgement_batch and finalize_sourcing_run_evaluation_unchecked to build the row''s final evidence. Null for every other row.';

-- ---------------------------------------------------------------------------
-- 3. The 12-argument settle door, created from the live 11-argument body so
--    every earlier in-place patch is carried over. Each replacement demands
--    exactly one occurrence of its marker, so a changed definition fails the
--    migration instead of silently skipping.
-- ---------------------------------------------------------------------------

do $patch$
declare
  definition text;
  marker text;
  replacement text;
  markers text[][] := array[
    array[
      $old$p_cost_minor bigint)$old$,
      $new$p_cost_minor bigint, p_projection_version integer)$new$
    ],
    array[
      $old$or p_cost_minor is null or p_cost_minor<0$old$,
      $new$or p_cost_minor is null or p_cost_minor<0
    or p_projection_version is null or p_projection_version<1$new$
    ],
    array[
      $old$or (checklist_evidence_value->>'schemaVersion')::integer not in (3, 4, 5)$old$,
      $new$or (checklist_evidence_value->>'schemaVersion')::integer not in (3, 4, 5, 6)$new$
    ],
    array[
      $old$'settlementHash',settlement_hash),$old$,
      $new$'settlementHash',settlement_hash,'projectionVersion',p_projection_version),$new$
    ]
  ];
  marker_index integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)'::pg_catalog.regprocedure
  ) into strict definition;
  for marker_index in 1 .. pg_catalog.array_length(markers, 1) loop
    marker := markers[marker_index][1];
    replacement := markers[marker_index][2];
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected settle_sourcing_judgement_batch definition at marker %', marker_index;
    end if;
    definition := pg_catalog.replace(definition, marker, replacement);
  end loop;
  execute definition;
end
$patch$;

comment on function private.settle_sourcing_judgement_batch(uuid, integer, uuid, uuid, jsonb, jsonb, text, boolean, integer, integer, bigint, integer) is
  'F13 (PRO-263). Worker-only settle of one judgement batch attempt. PRO-343: p_projection_version is the version of the profile projection the judge was shown, stored as ai_runs.output_json.projectionVersion; a null or non-positive value is refused. The settlement hash does not include it.';

-- Rolling-compatibility 11-argument signature: a build that predates the
-- projection version judged on projection 1.
create or replace function private.settle_sourcing_judgement_batch(
  p_job_id uuid, p_batch_index integer, p_ai_run_id uuid, p_claim_token uuid,
  p_rows jsonb, p_diagnostics jsonb, p_error_code text, p_retryable boolean,
  p_input_token_count integer, p_output_token_count integer, p_cost_minor bigint
)
returns table (outcome text, scored_count integer)
language sql volatile security definer set search_path = ''
as $function$
  select * from private.settle_sourcing_judgement_batch(
    p_job_id, p_batch_index, p_ai_run_id, p_claim_token, p_rows, p_diagnostics,
    p_error_code, p_retryable, p_input_token_count, p_output_token_count,
    p_cost_minor, 1::integer
  );
$function$;

comment on function private.settle_sourcing_judgement_batch(uuid, integer, uuid, uuid, jsonb, jsonb, text, boolean, integer, integer, bigint) is
  'Rolling-compatibility 11-argument signature: a thin wrapper over the 12-argument door that records projection version 1.';

revoke all on function
  private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer),
  private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer),
  private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 4. The completeness check accepts v6 evidence as well as v3 to v5.
-- ---------------------------------------------------------------------------

do $patch$
declare
  definition text;
  marker text := $old$and ce.checklist_evidence_json->>'schemaVersion' in ('3','4','5')$old$;
  replacement text := $new$and ce.checklist_evidence_json->>'schemaVersion' in ('3','4','5','6')$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.sourcing_run_result_evaluation_complete(uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected sourcing_run_result_evaluation_complete evidence version check';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

-- ---------------------------------------------------------------------------
-- 5. Self-check.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regprocedure(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)'
  ) is null
  or pg_catalog.to_regprocedure(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'
  ) is null then
    raise exception 'Both settle_sourcing_judgement_batch signatures are required';
  end if;
  if pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'::pg_catalog.regprocedure
  ) not like '%''projectionVersion'',p_projection_version%'
  or pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)'::pg_catalog.regprocedure
  ) not like '%not in (3, 4, 5, 6)%' then
    raise exception 'The 12-argument settle door does not record the projection version';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = 'app.candidate_evaluations'::pg_catalog.regclass
      and c.conname = 'candidate_evaluations_kind_check'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%ARRAY[1, 2, 3, 4, 5, 6]%'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%evaluatorVersion%'
  ) then
    raise exception 'candidate_evaluations_kind_check does not admit evidence v6';
  end if;
  if pg_catalog.pg_get_functiondef(
    'private.sourcing_run_result_evaluation_complete(uuid)'::pg_catalog.regprocedure
  ) not like '%in (''3'',''4'',''5'',''6'')%' then
    raise exception 'sourcing_run_result_evaluation_complete does not admit evidence v6';
  end if;
end
$check$;

reset search_path;
reset role;
commit;
