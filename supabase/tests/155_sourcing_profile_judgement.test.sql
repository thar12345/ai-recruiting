-- F13 (PRO-263) with PRO-296 durable scoring: profile judgement remains
-- run-pinned, complete coverage is required, and attempts settle atomically.
begin;

select plan(41);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260920150000'
      and revision.minimum_runtime_revision = '20260920150000'
      and revision.release_sha is null
  ),
  'the judgement revision self-raises the compatibility floor'
);

-- ---------------------------------------------------------------------------
-- criterion_evaluations_outcome_check widened with "partial"
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.criterion_evaluations'::regclass
      and conname = 'criterion_evaluations_outcome_check'
      and pg_catalog.pg_get_constraintdef(oid)
        like '%''partial''%'
  ),
  'criterion_evaluations_outcome_check now allows "partial"'
);

-- ---------------------------------------------------------------------------
-- The seeded prompt
-- ---------------------------------------------------------------------------

-- S6 (PRO-305) retires v1 and activates v2 (openai/gpt-6-sol, reasoning
-- effort medium) through the same reviewed retire-then-activate shape the
-- chat prompt uses, and v3 (profile text and employer description as untrusted
-- evidence) retires v2 the same way; capability alone selects several rows, so
-- this filters for the exact currently-active one.
select is(
  (
    select prompt_row.provider || ':' || prompt_row.model_default
      || ':' || prompt_row.version_number::text
      || ':' || (prompt_row.activated_at is not null)::text
      || ':' || (prompt_row.retired_at is null)::text
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_profile_judgement'
      and prompt_row.retired_at is null
  ),
  'openai:gpt-6-sol:3:true:true',
  'sourcing_profile_judgement v3 is seeded, active openai/gpt-6-sol'
);

select is(
  (
    select prompt_row.retired_at is not null
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_profile_judgement'
      and prompt_row.version_number = 1
  ),
  true,
  'sourcing_profile_judgement v1 is retired'
);

select is(
  (
    select prompt_row.retired_at is not null
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_profile_judgement'
      and prompt_row.version_number = 2
  ),
  true,
  'sourcing_profile_judgement v2 is retired rather than deleted'
);

select is(
  (
    select prompt_row.schema_hash
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_profile_judgement'
      and prompt_row.version_number = 1
  ),
  (
    select pg_catalog.encode(
      extensions.digest(
        pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'),
        'sha256'
      ),
      'hex'
    )
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_profile_judgement'
      and prompt_row.version_number = 1
  ),
  'the stored schema_hash matches a fresh digest of the stored output_schema_json'
);

-- ---------------------------------------------------------------------------
-- Grants: worker-only scoring doors and no old settlement bypass
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_to_string(
      pg_catalog.array_agg(
        function_row.function_name || ':'
        || pg_catalog.has_function_privilege(
          'provena_web', function_row.signature, 'EXECUTE'
        )::text || ':'
        || pg_catalog.has_function_privilege(
          'provena_worker', function_row.signature, 'EXECUTE'
        )::text
        order by function_row.function_name
      ),
      ','
    )
    from (values
      ('begin_sourcing_run_evaluation', 'private.begin_sourcing_run_evaluation(uuid)'),
      ('begin_sourcing_judgement_batch', 'private.begin_sourcing_judgement_batch(uuid,integer)'),
      ('settle_sourcing_judgement_batch', 'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)'),
      ('finalize_sourcing_run_evaluation', 'private.finalize_sourcing_run_evaluation(uuid)')
    ) as function_row(function_name, signature)
  ),
  'begin_sourcing_judgement_batch:false:true,begin_sourcing_run_evaluation:false:true,finalize_sourcing_run_evaluation:false:true,settle_sourcing_judgement_batch:false:true',
  'every judgement scoring door is worker-only'
);

select ok(
  pg_catalog.to_regprocedure('private.complete_sourcing_judgement_batch(uuid,uuid,jsonb,integer,integer,bigint)') is null
  and pg_catalog.to_regprocedure('private.fail_sourcing_judgement_batch(uuid,uuid,text)') is null,
  'old complete and fail doors cannot bypass token-bound atomic settlement'
);

select is(
  (
    select pg_catalog.has_function_privilege(
      'provena_web',
      'private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer)',
      'EXECUTE'
    )::text
    || ':' || pg_catalog.has_function_privilege(
      'provena_worker',
      'private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer)',
      'EXECUTE'
    )::text
  ),
  'true:false',
  'the recreated results page door is still web-only'
);

-- ---------------------------------------------------------------------------
-- Shared fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id) values ('00000000-0000-4000-8000-000000015501');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000015511',
  '00000000-0000-4000-8000-000000015501',
  'judgement-fixture@example.com',
  'Judgement Fixture CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000015521',
  'Judgement Fixture Co',
  'judgement-fixture-co',
  'America/New_York',
  '00000000-0000-4000-8000-000000015511'
);

-- ---------------------------------------------------------------------------
-- Scenario roles (one per scenario keeps "one active run per Role" from
-- ever interfering between scenarios).
-- ---------------------------------------------------------------------------

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values
  ('00000000-0000-4000-8000-000000015531', '00000000-0000-4000-8000-000000015521', 'Judgement Swap Role', 'active', 'America/New_York', '00000000-0000-4000-8000-000000015511'),
  ('00000000-0000-4000-8000-000000015532', '00000000-0000-4000-8000-000000015521', 'Judgement Failed Batch Role', 'active', 'America/New_York', '00000000-0000-4000-8000-000000015511'),
  ('00000000-0000-4000-8000-000000015533', '00000000-0000-4000-8000-000000015521', 'Signal Only Role', 'active', 'America/New_York', '00000000-0000-4000-8000-000000015511'),
  ('00000000-0000-4000-8000-000000015534', '00000000-0000-4000-8000-000000015521', 'Stale Recovery Role', 'active', 'America/New_York', '00000000-0000-4000-8000-000000015511');

insert into app.role_brains (id, role_id)
values
  ('00000000-0000-4000-8000-000000015541', '00000000-0000-4000-8000-000000015531'),
  ('00000000-0000-4000-8000-000000015542', '00000000-0000-4000-8000-000000015532'),
  ('00000000-0000-4000-8000-000000015543', '00000000-0000-4000-8000-000000015533'),
  ('00000000-0000-4000-8000-000000015544', '00000000-0000-4000-8000-000000015534');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values
  ('00000000-0000-4000-8000-000000015551', '00000000-0000-4000-8000-000000015541', 1, 'human_edit'::app.brain_version_source, 1, 'judgement-checksum-1', '{}'::jsonb, '00000000-0000-4000-8000-000000015511'),
  ('00000000-0000-4000-8000-000000015552', '00000000-0000-4000-8000-000000015542', 1, 'human_edit'::app.brain_version_source, 1, 'judgement-checksum-2', '{}'::jsonb, '00000000-0000-4000-8000-000000015511'),
  ('00000000-0000-4000-8000-000000015553', '00000000-0000-4000-8000-000000015543', 1, 'human_edit'::app.brain_version_source, 1, 'judgement-checksum-3', '{}'::jsonb, '00000000-0000-4000-8000-000000015511'),
  ('00000000-0000-4000-8000-000000015554', '00000000-0000-4000-8000-000000015544', 1, 'human_edit'::app.brain_version_source, 1, 'judgement-checksum-4', '{}'::jsonb, '00000000-0000-4000-8000-000000015511');

update app.role_brains set current_version_id = '00000000-0000-4000-8000-000000015551', latest_approved_version_id = '00000000-0000-4000-8000-000000015551' where id = '00000000-0000-4000-8000-000000015541';
update app.role_brains set current_version_id = '00000000-0000-4000-8000-000000015552', latest_approved_version_id = '00000000-0000-4000-8000-000000015552' where id = '00000000-0000-4000-8000-000000015542';
update app.role_brains set current_version_id = '00000000-0000-4000-8000-000000015553', latest_approved_version_id = '00000000-0000-4000-8000-000000015553' where id = '00000000-0000-4000-8000-000000015543';
update app.role_brains set current_version_id = '00000000-0000-4000-8000-000000015554', latest_approved_version_id = '00000000-0000-4000-8000-000000015554' where id = '00000000-0000-4000-8000-000000015544';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values
  ('00000000-0000-4000-8000-000000015561', '00000000-0000-4000-8000-000000015531', '00000000-0000-4000-8000-000000015571', '00000000-0000-4000-8000-000000015571'),
  ('00000000-0000-4000-8000-000000015562', '00000000-0000-4000-8000-000000015532', '00000000-0000-4000-8000-000000015572', '00000000-0000-4000-8000-000000015572'),
  ('00000000-0000-4000-8000-000000015563', '00000000-0000-4000-8000-000000015533', '00000000-0000-4000-8000-000000015573', '00000000-0000-4000-8000-000000015573'),
  ('00000000-0000-4000-8000-000000015564', '00000000-0000-4000-8000-000000015534', '00000000-0000-4000-8000-000000015574', '00000000-0000-4000-8000-000000015574');

-- Scenario 1 & 4 (swap, stale recovery): one judgement criterion only, no
-- signal criterion, so a row's pre-evaluation match_score is null and
-- match_rank falls back to provider order until the judgement pass finishes.
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000015571', '00000000-0000-4000-8000-000000015561',
  1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000015551',
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"judgement","signal":null,"text":"Has built payments infrastructure","values":null,"companyIds":null,"min":null,"max":null,"weight":"high"}],"sort":"stable"}'::jsonb,
  'Current title includes Founding Account Executive',
  'Judgement: has built payments infrastructure (high)',
  'Synthetic F13 judgement fixture.',
  '00000000-0000-4000-8000-000000015511'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000015572', '00000000-0000-4000-8000-000000015562',
  1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000015552',
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"judgement","signal":null,"text":"Has shipped a marketplace product","values":null,"companyIds":null,"min":null,"max":null,"weight":"medium"}],"sort":"stable"}'::jsonb,
  'Current title includes Founding Account Executive',
  'Judgement: has shipped a marketplace product (medium)',
  'Synthetic F13 failed-batch fixture.',
  '00000000-0000-4000-8000-000000015511'
);

-- Scenario 3: signal criterion only, no judgement -- proves complete_sourcing_run
-- still completes directly.
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000015573', '00000000-0000-4000-8000-000000015563',
  1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000015553',
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"signal","signal":"company_set","text":null,"values":null,"companyIds":[424242],"min":null,"max":null,"weight":"high"}],"sort":"stable"}'::jsonb,
  'Current title includes Founding Account Executive',
  'Company set: 424242 (high)',
  'Synthetic F13 signal-only fixture.',
  '00000000-0000-4000-8000-000000015511'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000015574', '00000000-0000-4000-8000-000000015564',
  1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000015554',
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"judgement","signal":null,"text":"Has run a PLG motion","values":null,"companyIds":null,"min":null,"max":null,"weight":"low"}],"sort":"stable"}'::jsonb,
  'Current title includes Founding Account Executive',
  'Judgement: has run a PLG motion (low)',
  'Synthetic F13 stale-recovery fixture.',
  '00000000-0000-4000-8000-000000015511'
);

-- ---------------------------------------------------------------------------
-- Scenario 1: mixed rank swap, Candidacy follow, idempotent batch replay
-- ---------------------------------------------------------------------------

select created.job_id, created.run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015511', '00000000-0000-4000-8000-000000015501',
  '00000000-0000-4000-8000-000000015531', '00000000-0000-4000-8000-000000015571',
  null, 300, null, 'r-155-scenario-1', pg_catalog.gen_random_uuid()
) as created \gset s1_

select claim_token from private.claim_sourcing_run(:'s1_job_id'::uuid) \gset s1_claim_

select outcome, persisted_count from private.persist_sourcing_run_chunk(
  :'s1_job_id'::uuid, :'s1_claim_claim_token'::uuid,
  ('[' ||
    '{"providerRank":1,"providerPersonId":"crust-155-1a","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Rank One Pre","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":2,"currentEmployment":[]},"contentChecksum":"1155000000000000000000000000000000000000000000000000000000000001","matchRank":1,"matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}},' ||
    '{"providerRank":2,"providerPersonId":"crust-155-1b","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Rank Two Pre","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":2,"currentEmployment":[]},"contentChecksum":"1155000000000000000000000000000000000000000000000000000000000002","matchRank":2,"matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}}' ||
  ']')::jsonb
) \gset s1_persist_

select is(:'s1_persist_outcome'::text || ':' || :'s1_persist_persisted_count'::integer, 'persisted:2', 'both scenario 1 rows persist eligible');

select outcome, run_id from private.complete_sourcing_run(
  :'s1_job_id'::uuid, :'s1_claim_claim_token'::uuid, 2, 0, null
) \gset s1_completed_

select is(:'s1_completed_outcome'::text, 'evaluating', 'a judgement ranking criterion with an eligible row moves the run to evaluating, not completed');

select id as job_id from app.job_runs
where job_type = 'evaluate-sourcing-run-v1' and idempotency_key = :'s1_run_id'
\gset s1_eval_

select outcome, batch_count from private.begin_sourcing_run_evaluation(:'s1_eval_job_id'::uuid) \gset s1_begin_run_

select is(:'s1_begin_run_outcome'::text || ':' || :'s1_begin_run_batch_count'::integer, 'claimed:1', 'begin_sourcing_run_evaluation claims the job and reports one batch of two rows');

select ok(
  exists (
    select 1 from app.strategy_criteria as criterion_row
    where criterion_row.strategy_version_id = '00000000-0000-4000-8000-000000015571'
      and criterion_row.criterion_key = 'judgement|Has built payments infrastructure'
      and criterion_row.effect = 'positive'
      and criterion_row.weight_label = 'high'
      and criterion_row.weight = 3
  ),
  'begin_sourcing_run_evaluation materialised exactly one strategy_criteria row for the judgement criterion'
);

-- Idempotent: replaying begin_sourcing_run_evaluation does not duplicate the
-- materialised criterion or change the batch count.
select outcome, batch_count from private.begin_sourcing_run_evaluation(:'s1_eval_job_id'::uuid) \gset s1_begin_run_again_
select is(
  :'s1_begin_run_again_outcome'::text || ':' || :'s1_begin_run_again_batch_count'::integer,
  'claimed:1',
  'begin_sourcing_run_evaluation is idempotent on replay'
);
select is(
  (select pg_catalog.count(*)::integer from app.strategy_criteria where strategy_version_id = '00000000-0000-4000-8000-000000015571'),
  1,
  'no duplicate strategy_criteria row from the replayed begin call'
);

select outcome, ai_run_id, claim_token, attempt_number, criteria_json, rows_json
from private.begin_sourcing_judgement_batch(:'s1_eval_job_id'::uuid, 0)
\gset s1_batch_

select is(:'s1_batch_outcome'::text, 'claimed', 'begin_sourcing_judgement_batch claims batch 0');
select is(:'s1_batch_attempt_number'::integer,1,
  'the durable first claim consumes exactly one attempt');
select is(
  (select pg_catalog.jsonb_array_length(:'s1_batch_rows_json'::jsonb)),
  2,
  'the batch carries both eligible rows'
);

select criterion_row.id as criterion_id from app.strategy_criteria as criterion_row
where criterion_row.strategy_version_id = '00000000-0000-4000-8000-000000015571'
  and criterion_row.criterion_key = 'judgement|Has built payments infrastructure'
\gset s1_crit_

select result_row.id as result_id, result_row.provider_rank
from app.sourcing_run_results as result_row
where result_row.sourcing_run_id = :'s1_run_id'::uuid
  and result_row.provider_rank = 1
\gset s1_row_a_

select result_row.id as result_id, result_row.provider_rank
from app.sourcing_run_results as result_row
where result_row.sourcing_run_id = :'s1_run_id'::uuid
  and result_row.provider_rank = 2
\gset s1_row_b_

select candidacy_id from app.sourcing_run_results where id = :'s1_row_b_result_id'::uuid \gset s1_row_b_

-- Row A (provider_rank 1, currently ahead) scores low; row B (provider_rank
-- 2, currently behind) scores high -- finalize must swap their match_rank.
select format(
    '[{"resultId":"%s","score":0,"tier":3,"rankingReason":"No payments evidence found.","thresholdsVersion":1,"assessments":[{"strategyCriterionId":"%s","outcome":"missed","scoreContribution":0,"explanation":"No mention of payments work in the profile."}]},{"resultId":"%s","score":100,"tier":1,"rankingReason":"Built payments infrastructure at two prior companies.","thresholdsVersion":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Led the payments platform build twice."}]}]',
    :'s1_row_a_result_id', :'s1_crit_criterion_id',
    :'s1_row_b_result_id', :'s1_crit_criterion_id'
  )::jsonb as rows_json \gset s1_payload_
select outcome, scored_count from private.settle_sourcing_judgement_batch(
  :'s1_eval_job_id'::uuid,0,:'s1_batch_ai_run_id'::uuid,
  :'s1_batch_claim_token'::uuid,:'s1_payload_rows_json'::jsonb,
  '{"expectedCount":2,"validCount":2,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null,false,50,30,0
) \gset s1_complete_batch_

select is(:'s1_complete_batch_outcome'::text || ':' || :'s1_complete_batch_scored_count'::integer, 'settled:2', 'atomic settlement scores both rows');

-- Idempotent replay: the same ai_run_id, already succeeded, replays without
-- writing a second evaluation.
select outcome, scored_count from private.settle_sourcing_judgement_batch(
  :'s1_eval_job_id'::uuid,0,:'s1_batch_ai_run_id'::uuid,
  :'s1_batch_claim_token'::uuid,:'s1_payload_rows_json'::jsonb,
  '{"expectedCount":2,"validCount":2,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null,false,50,30,0
) \gset s1_complete_batch_replay_
select is(:'s1_complete_batch_replay_outcome'::text, 'replayed', 'an exact settlement replay is idempotent');
select is(
  (select pg_catalog.count(*)::integer from app.candidate_evaluations where sourcing_run_result_id in (:'s1_row_a_result_id'::uuid, :'s1_row_b_result_id'::uuid)),
  2,
  'exactly one candidate_evaluations row per scored result, no duplicate from the replay'
);

select is(
  (
    select candidacy_row.current_tier::text || ':' || candidacy_row.current_score::text
      || ':' || candidacy_row.current_ranking_reason || ':' || (candidacy_row.latest_evaluation_id is not null)::text
    from app.candidacies as candidacy_row
    where candidacy_row.id = :'s1_row_b_candidacy_id'::uuid
  ),
  '1:100.0000:Built payments infrastructure at two prior companies.:true',
  'the winning row''s Candidacy projects the blended tier, score, reason and evaluation pointer'
);

select outcome, run_id, scored_count, eligible_count from private.finalize_sourcing_run_evaluation(:'s1_eval_job_id'::uuid) \gset s1_finalize_

select is(
  :'s1_finalize_outcome'::text || ':' || :'s1_finalize_scored_count'::integer || ':' || :'s1_finalize_eligible_count'::integer,
  'completed:2:2',
  'finalize_sourcing_run_evaluation completes the run with both rows scored'
);

select is(
  (select status::text from app.sourcing_runs where id = :'s1_run_id'::uuid),
  'completed',
  'the run itself is now completed'
);

select is(
  (
    select pg_catalog.array_agg(result_row.provider_rank::text || ':' || result_row.match_rank::text || ':' || result_row.match_score::text order by result_row.provider_rank)
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = :'s1_run_id'::uuid
  ),
  array['1:2:0.0000', '2:1:100.0000']::text[],
  'the shift-then-settle rewrite swapped match_rank: provider rank 2 (the higher blended score) now leads provider rank 1'
);

-- Replaying finalize is a safe no-op.
select outcome from private.finalize_sourcing_run_evaluation(:'s1_eval_job_id'::uuid) \gset s1_finalize_replay_
select is(:'s1_finalize_replay_outcome'::text, 'replayed', 'finalize_sourcing_run_evaluation replays safely once the job has succeeded');

-- ---------------------------------------------------------------------------
-- Scenario 2: a refused batch leaves the run visibly incomplete.
-- ---------------------------------------------------------------------------

select created.job_id, created.run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015511', '00000000-0000-4000-8000-000000015501',
  '00000000-0000-4000-8000-000000015532', '00000000-0000-4000-8000-000000015572',
  null, 300, null, 'r-155-scenario-2', pg_catalog.gen_random_uuid()
) as created \gset s2_

select claim_token from private.claim_sourcing_run(:'s2_job_id'::uuid) \gset s2_claim_

select outcome from private.persist_sourcing_run_chunk(
  :'s2_job_id'::uuid, :'s2_claim_claim_token'::uuid,
  '[{"providerRank":1,"providerPersonId":"crust-155-2a","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Unscored Row","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":2,"currentEmployment":[]},"contentChecksum":"2155000000000000000000000000000000000000000000000000000000000001","matchRank":1,"matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}}]'::jsonb
) \gset s2_persist_

select outcome from private.complete_sourcing_run(:'s2_job_id'::uuid, :'s2_claim_claim_token'::uuid, 1, 0, null) \gset s2_completed_
select is(:'s2_completed_outcome'::text, 'evaluating', 'scenario 2 also moves to evaluating');

select id as job_id from app.job_runs where job_type = 'evaluate-sourcing-run-v1' and idempotency_key = :'s2_run_id' \gset s2_eval_
select outcome, batch_count from private.begin_sourcing_run_evaluation(:'s2_eval_job_id'::uuid) \gset s2_begin_run_
select outcome, ai_run_id, claim_token from private.begin_sourcing_judgement_batch(:'s2_eval_job_id'::uuid, 0) \gset s2_batch_

select outcome from private.settle_sourcing_judgement_batch(
  :'s2_eval_job_id'::uuid,0,:'s2_batch_ai_run_id'::uuid,
  :'s2_batch_claim_token'::uuid,'[]'::jsonb,
  '{"expectedCount":1,"validCount":0,"missingCount":1,"invalidCount":0,"reasons":{}}'::jsonb,
  'provider_refused',false,0,0,0) \gset s2_fail_
select is(:'s2_fail_outcome'::text, 'settled', 'a refused attempt settles its exact token');
select is(
  (select status::text from app.ai_runs where id = :'s2_batch_ai_run_id'::uuid),
  'failed',
  'the batch AI run itself is failed'
);
select is(
  (select pg_catalog.count(*)::integer from app.candidate_evaluations ce join app.sourcing_run_results r on r.id = ce.sourcing_run_result_id where r.sourcing_run_id = :'s2_run_id'::uuid),
  0,
  'refused settlement writes no evaluation'
);

-- Replaying fail on an already-failed AI run is a safe no-op.
select outcome from private.settle_sourcing_judgement_batch(
  :'s2_eval_job_id'::uuid,0,:'s2_batch_ai_run_id'::uuid,
  :'s2_batch_claim_token'::uuid,'[]'::jsonb,
  '{"expectedCount":1,"validCount":0,"missingCount":1,"invalidCount":0,"reasons":{}}'::jsonb,
  'provider_refused',false,0,0,0) \gset s2_fail_replay_
select is(:'s2_fail_replay_outcome'::text, 'replayed', 'an exact failed settlement replay is idempotent');

select outcome, scored_count from private.finalize_sourcing_run_evaluation(:'s2_eval_job_id'::uuid) \gset s2_finalize_
select is(:'s2_finalize_outcome'::text || ':' || :'s2_finalize_scored_count'::integer, 'failed:0', 'finalization refuses to complete an unscored eligible result');
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'s2_run_id'::uuid)),
  '1:0:1','failed scoring preserves the exact missing result count');

select is(
  (select match_score is null and match_rank = 1 from app.sourcing_run_results where sourcing_run_id = :'s2_run_id'::uuid),
  true,
  'the unscored row keeps its null (F7 code) match_score and its provider-order match_rank'
);

-- ---------------------------------------------------------------------------
-- Scenario 3: no judgement criterion on the pinned version -- the run
-- completes directly and never reaches evaluating.
-- ---------------------------------------------------------------------------

select created.job_id, created.run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015511', '00000000-0000-4000-8000-000000015501',
  '00000000-0000-4000-8000-000000015533', '00000000-0000-4000-8000-000000015573',
  null, 300, null, 'r-155-scenario-3', pg_catalog.gen_random_uuid()
) as created \gset s3_

select claim_token from private.claim_sourcing_run(:'s3_job_id'::uuid) \gset s3_claim_

select outcome from private.persist_sourcing_run_chunk(
  :'s3_job_id'::uuid, :'s3_claim_claim_token'::uuid,
  '[{"providerRank":1,"providerPersonId":"crust-155-3a","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Signal Only Row","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":2,"currentEmployment":[]},"contentChecksum":"3155000000000000000000000000000000000000000000000000000000000001","matchRank":1,"matchScore":0,"signalScores":{"schemaVersion":1,"criteria":[{"key":"signal|company_set","signal":"company_set","weight":"high","status":"unknown","fulfilment":0}],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}}]'::jsonb
) \gset s3_persist_

select outcome from private.complete_sourcing_run(:'s3_job_id'::uuid, :'s3_claim_claim_token'::uuid, 1, 0, null) \gset s3_completed_
select is(:'s3_completed_outcome'::text, 'completed', 'a pinned version with no judgement criterion still completes directly, exactly as F6/F7 left it');
select is((select ce.evaluation_kind||':'||ce.score::text||':'||ce.tier::text||':'||
    (ce.ai_run_id is null)::text from app.candidate_evaluations ce
    join app.sourcing_run_results rr on rr.id=ce.sourcing_run_result_id
    where rr.sourcing_run_id=:'s3_run_id'::uuid),
  'deterministic:0.0000:3:true',
  'a signal-only score is persisted as deterministic evidence without an AI run');
select ok(
  not exists (
    select 1 from app.job_runs
    where job_type = 'evaluate-sourcing-run-v1' and idempotency_key = :'s3_run_id'
  ),
  'no evaluation job is ever created for a run with no judgement criterion'
);

-- ---------------------------------------------------------------------------
-- Scenario 4: a stale evaluation job is failed as incomplete before a new
-- search can start. Its prior result never becomes a completed review run.
-- ---------------------------------------------------------------------------

select created.job_id, created.run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015511', '00000000-0000-4000-8000-000000015501',
  '00000000-0000-4000-8000-000000015534', '00000000-0000-4000-8000-000000015574',
  null, 300, null, 'r-155-scenario-4-first', pg_catalog.gen_random_uuid()
) as created \gset s4_

select claim_token from private.claim_sourcing_run(:'s4_job_id'::uuid) \gset s4_claim_

select outcome from private.persist_sourcing_run_chunk(
  :'s4_job_id'::uuid, :'s4_claim_claim_token'::uuid,
  '[{"providerRank":1,"providerPersonId":"crust-155-4a","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Stale Row","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":2,"currentEmployment":[]},"contentChecksum":"4155000000000000000000000000000000000000000000000000000000000001","matchRank":1,"matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}}]'::jsonb
) \gset s4_persist_

select outcome from private.complete_sourcing_run(:'s4_job_id'::uuid, :'s4_claim_claim_token'::uuid, 1, 0, null) \gset s4_completed_
select is(:'s4_completed_outcome'::text, 'evaluating', 'scenario 4 also moves to evaluating');

select id as job_id from app.job_runs where job_type = 'evaluate-sourcing-run-v1' and idempotency_key = :'s4_run_id' \gset s4_eval_

-- Simulate an abandoned worker: no heartbeat for well over the 180-second
-- lease horizon, still "pending" (the worker never even claimed it).
update app.job_runs
set created_at = pg_catalog.transaction_timestamp() - interval '10 minutes',
  heartbeat_at = null
where id = :'s4_eval_job_id'::uuid;

select outcome, was_replayed from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015511', '00000000-0000-4000-8000-000000015501',
  '00000000-0000-4000-8000-000000015534', '00000000-0000-4000-8000-000000015574',
  null, 300, null, 'r-155-scenario-4-second', pg_catalog.gen_random_uuid()
) \gset s4_recovery_

select is(:'s4_recovery_outcome'::text, 'created', 'a stale evaluation does not block a fresh request for the same Role');

select is(
  (select status::text from app.sourcing_runs where id = :'s4_run_id'::uuid),
  'failed',
  'the stale evaluation remains failed while its result lacks scoring evidence'
);

select is(
  (select status::text from app.job_runs where id = :'s4_eval_job_id'::uuid),
  'failed',
  'the stale evaluation job itself settles failed'
);

select * from finish();
rollback;
