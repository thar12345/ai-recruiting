begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- T1 (PRO-308): checklist evidence schema v4.
--
-- Evidence v4 adds eight per-requirement detail keys (years, estimatedAge,
-- graduationYear, companyHeadcount, ageBasis, inferredGender, companyStage,
-- stageMeasured) for the age, graduation, gender and company stage/size
-- requirements. Nothing computes them yet: the evaluator writes every one as
-- null and reads the new predicate kinds as unverified. The migration only
-- admits the new version where the database checks the version.
--
-- Rows already stored or staged as v1 to v3 stay valid and are upgraded at the
-- read boundary in application code. A staged awaiting_judgement row written
-- before this deploy is still v3 when a later settle reads it back, so the
-- settle patch below accepts 3 and 4.
--
-- One-time effect on the chat turn: the stored spec JSON of a definition or
-- an employer_definition predicate lacks the new nullable keys, while the
-- parsed spec carries them as null. complete_sourcing_chat_turn compares the
-- raw stored jsonb with the parsed spec, so the first completed turn after
-- this change on a Role that has either appends one version even if nothing
-- else moved. It happens once per Role and changes no meaning.
-- ---------------------------------------------------------------------------

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261003000000', '20261003000000', null);

-- ---------------------------------------------------------------------------
-- 1. candidate_evaluations_kind_check: the checklist arm admits schemaVersion 4
--    and ties ai_run_id to a complete judgement on v3 or v4 evidence.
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
      and ((checklist_evidence_json ->> 'schemaVersion')::integer = any (array[1, 2, 3, 4]))
      and octet_length(checklist_evidence_json::text) <= 16384
      and (ai_run_id is not null) = (
        (checklist_evidence_json ->> 'schemaVersion')::integer in (3, 4)
        and checklist_evidence_json -> 'judgement' ->> 'state' = 'complete'
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 2. Column comments name the current version.
-- ---------------------------------------------------------------------------

comment on column app.candidate_evaluations.checklist_evidence_json is
  'S1 (PRO-300) v1 / S3 (PRO-302) v2 / S6 (PRO-305) v3 / T1 (PRO-308) v4: closed-shape, data-only per-requirement evidence for a checklist evaluation (evaluation_kind = ''checklist'') -- null for every other kind. v2 adds growthPctPerYear/growthMeasured/definitionId, v3 a per-requirement judgement and a top-level judgement.state, v4 the age, graduation, gender and company stage/size figures (all null until the tickets that compute them land). Nothing writes v1, v2 or v3 any more. Immutable, like every other evaluation column; a re-score is a new run/result, never an in-place edit.';

comment on column app.sourcing_run_results.code_checklist_evidence_json is
  'S6 (PRO-305). An awaiting_judgement row''s own staged code evidence (schemaVersion 4, judgement.state "none"; a row staged before T1 (PRO-308) is still schemaVersion 3 and is upgraded when read back), read back by settle_sourcing_judgement_batch and finalize_sourcing_run_evaluation_unchecked to build the row''s final evidence. Null for every other row.';

-- ---------------------------------------------------------------------------
-- 3. Two functions that check the evidence version accept v4 as well as v3.
--    Each patch demands exactly one occurrence of the marker, so a changed
--    definition fails the migration instead of silently skipping.
-- ---------------------------------------------------------------------------

do $patch$
declare
  definition text;
  marker text := $old$or (checklist_evidence_value->>'schemaVersion')::integer <> 3$old$;
  replacement text := $new$or (checklist_evidence_value->>'schemaVersion')::integer not in (3, 4)$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)'::pg_catalog.regprocedure
  ) into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected settle_sourcing_judgement_batch evidence version check';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

do $patch$
declare
  definition text;
  marker text := $old$and ce.checklist_evidence_json->>'schemaVersion'='3'$old$;
  replacement text := $new$and ce.checklist_evidence_json->>'schemaVersion' in ('3','4')$new$;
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

reset search_path;
reset role;
commit;
