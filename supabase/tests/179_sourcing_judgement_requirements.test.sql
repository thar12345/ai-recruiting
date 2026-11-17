-- S6 (PRO-305): AI-judged requirements and preferences, only on survivors.
-- Proves the awaiting_judgement eligibility, the shared judgement-criteria
-- helper, admit_checklist_survivor's fresh duplicate/suppression re-check at
-- settle, a judged Hidden verdict, the fail-closed finalize (an unjudged row
-- fails the run sourcing_scoring_incomplete and is judged on the repair
-- door's retry, never admitted on its provisional band), and that awaiting
-- rows cannot be reviewed.
begin;

select plan(107);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260930000000'
      and revision.minimum_runtime_revision = '20260930000000'
      and revision.release_sha is null
  ),
  'the judgement requirements revision self-raises the compatibility floor'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.sourcing_run_results'::regclass
      and column_row.attname = 'code_checklist_evidence_json'
      and column_row.attnum > 0
      and not column_row.attisdropped
      and not column_row.attnotnull
  ),
  'sourcing_run_results carries a nullable code_checklist_evidence_json'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.sourcing_run_results'::regclass
      and conname = 'sourcing_run_results_eligibility_check'
      and pg_catalog.pg_get_constraintdef(oid) like '%awaiting_judgement%'
  ),
  'sourcing_run_results_eligibility_check now admits awaiting_judgement'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one active Role with a judgement-bearing checklist strategy
-- version -- one employer requirement (code-checked), one judgement
-- requirement, one judgement preference.
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000017901');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000017902',
  '00000000-0000-4000-8000-000000017901',
  'judgement-fixture@example.com',
  'Judgement Fixture CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000017903',
  'Judgement Fixture Co',
  'judgement-fixture-co',
  'America/New_York',
  '00000000-0000-4000-8000-000000017902'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000017904',
  '00000000-0000-4000-8000-000000017903',
  'Judgement Role',
  'active'::app.role_status,
  'America/New_York',
  '00000000-0000-4000-8000-000000017902'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000017905',
  '00000000-0000-4000-8000-000000017904'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000017906',
  '00000000-0000-4000-8000-000000017905',
  1, 'human_edit'::app.brain_version_source, 1,
  'judgement-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000017902'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000017906',
  latest_approved_version_id = '00000000-0000-4000-8000-000000017906'
where id = '00000000-0000-4000-8000-000000017905';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000017907',
  '00000000-0000-4000-8000-000000017904',
  '00000000-0000-4000-8000-000000017908',
  '00000000-0000-4000-8000-000000017908'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000017908',
  '00000000-0000-4000-8000-000000017907',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000017906',
  ('{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable",' ||
    '"ranking":[{"kind":"judgement","text":"Seems ambitious","weight":"medium","signal":null,"values":null,"companyIds":null,"min":null,"max":null}],' ||
    '"requirements":[' ||
      '{"id":"employer-acme","label":"Worked at Acme","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"},' ||
      '{"id":"payments-infra","label":"Worked on payments infrastructure","rule":{"kind":"judgement","text":"has worked on payments infrastructure"},"allowance":{"min":null,"max":null},"origin":"agent"}' ||
    '],"definitions":[],"notes":{"assumptions":[],"answers":[]}}')::jsonb,
  'Employer Acme plus payments infra judgement',
  'One judgement preference',
  'Synthetic S6 judgement fixture.',
  '00000000-0000-4000-8000-000000017902'
);

-- ---------------------------------------------------------------------------
-- private.sourcing_version_judgement_criteria: both roles, correct key,
-- role, requirement id and ordinal.
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.string_agg(
      criterion.criterion_key || ':' || criterion.role || ':'
        || coalesce(criterion.requirement_id, 'null') || ':' || criterion.ordinal::text,
      '|' order by criterion.role, criterion.ordinal
    )
    from private.sourcing_version_judgement_criteria(
      '00000000-0000-4000-8000-000000017908'
    ) as criterion
  ),
  'judgement|Seems ambitious:preference:null:0'
    || '|requirement|has worked on payments infrastructure:requirement:payments-infra:101',
  'the helper lists both a requirement and a preference judgement criterion, each correctly keyed'
);

-- ---------------------------------------------------------------------------
-- Scan: request, claim page 1, persist six rows -- one hidden by the code
-- requirement, five survivors that all become awaiting_judgement.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id, run_number
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', '00000000-0000-4000-8000-000000017908',
  0, 100, null, 'r-judgement-fixture', pg_catalog.gen_random_uuid(),
  50, 3500
) \gset request_

select is(:'request_outcome'::text, 'created', 'the judgement-bearing checklist strategy admits a run request');

select claim_token, run_id, page_id
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 1)
\gset claim_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'claim_page_id'::uuid
) \gset dispatch_

select outcome, persisted_count, run_duplicate_count
from private.persist_sourcing_run_chunk(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid,
  ('[' ||
    -- Row 1: fails the code employer requirement outright -- hidden at
    -- persist, never staged, never reaches awaiting.
    '{"providerRank":1,"providerPersonId":"crust-hidden-1","linkedinUrl":null,"firstName":"Hidden","lastName":"Candidate","fullName":"Hidden Candidate","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Hidden Candidate"},"contentChecksum":"h111111111111111111111111111111111111111111111111111111111111111","signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"hidden","checklistEvidence":{"schemaVersion":3,"closeness":0,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"fail","closeness":0,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},' ||
    -- Row 2: passes the code requirement, awaits judgement -- the judge
    -- will later verdict "met" and admit it.
    '{"providerRank":2,"providerPersonId":"crust-eligible-1","linkedinUrl":null,"firstName":"Pat","lastName":"Eligible","fullName":"Pat Eligible","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Eligible"},"contentChecksum":"e222222222222222222222222222222222222222222222222222222222222222","matchRank":1,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},' ||
    -- Row 3: passes the code requirement, awaits judgement -- the judge
    -- will later verdict "not" and hide it.
    '{"providerRank":3,"providerPersonId":"crust-willbehidden-1","linkedinUrl":null,"firstName":"Sam","lastName":"WillBeHidden","fullName":"Sam WillBeHidden","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Sam WillBeHidden"},"contentChecksum":"w333333333333333333333333333333333333333333333333333333333333333","matchRank":2,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},' ||
    -- Row 4: passes the code requirement, awaits judgement -- an
    -- independent Candidacy will be opened for this exact person before
    -- settle, so settle re-checks duplicate fresh and resolves it without
    -- ever calling the judge's verdict authoritative.
    '{"providerRank":4,"providerPersonId":"crust-duplicate-1","linkedinUrl":null,"firstName":"Drew","lastName":"Duplicate","fullName":"Drew Duplicate","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Drew Duplicate"},"contentChecksum":"d444444444444444444444444444444444444444444444444444444444444444","matchRank":3,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},' ||
    -- Row 5: passes the code requirement, awaits judgement -- the Company
    -- suppresses this exact person before settle.
    '{"providerRank":5,"providerPersonId":"crust-suppressed-1","linkedinUrl":null,"firstName":"Sky","lastName":"Suppressed","fullName":"Sky Suppressed","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Sky Suppressed"},"contentChecksum":"s555555555555555555555555555555555555555555555555555555555555555","matchRank":4,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},' ||
    -- Row 6: passes the code requirement, awaits judgement -- the judge
    -- never resolves it (a permanently failed batch), so finalize fails the
    -- run sourcing_scoring_incomplete and the repair door's retry judges it.
    '{"providerRank":6,"providerPersonId":"crust-exhausted-1","linkedinUrl":null,"firstName":"Exa","lastName":"Exhausted","fullName":"Exa Exhausted","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Exa Exhausted"},"contentChecksum":"x666666666666666666666666666666666666666666666666666666666666666","matchRank":5,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}}' ||
  ']')::jsonb
) \gset chunk_

select is(
  :'chunk_outcome'::text || ':' || :'chunk_persisted_count'::integer || ':'
    || :'chunk_run_duplicate_count'::integer,
  'persisted:6:0',
  'all six rows persist'
);

select id, person_id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 1 \gset hidden_
select id, person_id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 2 \gset eligible_
select id, person_id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 3 \gset willhide_
select id, person_id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 4 \gset duplicate_
select id, person_id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 5 \gset suppressed_
select id, person_id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 6 \gset exhausted_

select is(
  (
    select eligibility || ':' || band || ':' || (candidacy_id is null)::text
    from app.sourcing_run_results where id = :'hidden_id'::uuid
  ),
  'filtered:hidden:true',
  'the code-failed row is filtered immediately, never staged for judging'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'claim_run_id'::uuid and eligibility = 'awaiting_judgement'
  ),
  5,
  'the five code survivors are all staged awaiting_judgement, with no Candidacy'
);

select ok(
  (
    select candidacy_id is null and code_checklist_evidence_json is not null
      and match_rank > 0 and review_disposition = 'not_reviewable'
    from app.sourcing_run_results where id = :'eligible_id'::uuid
  ),
  'an awaiting row carries a provisional rank and staged code evidence, no Candidacy'
);

-- ---------------------------------------------------------------------------
-- Awaiting rows cannot be reviewed.
-- ---------------------------------------------------------------------------

select outcome
from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid, :'eligible_id'::uuid,
  null, null, '00000000-0000-4000-8000-000000017908', 0, 'pending',
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb
) \gset review_

select isnt(
  :'review_outcome'::text, 'approved',
  'an awaiting_judgement row cannot be approved -- it has no candidacy_id yet'
);

-- ---------------------------------------------------------------------------
-- Complete the scan: no rows remain awaiting the search itself, so
-- completion moves the run to 'evaluating' and appends the evaluation
-- job/outbox row rather than completing outright.
-- ---------------------------------------------------------------------------

select outcome
from private.settle_sourcing_run_page(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'claim_page_id'::uuid,
  'persisted', 100, 1500, 'cursor-1', 'more_available', 500, null,
  '[{"id":"employer-acme","passedCount":5},{"id":"payments-infra","passedCount":0}]'::jsonb
) \gset settle_page_

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 2)
\gset stop_

select outcome, run_id
from private.complete_sourcing_run(
  :'request_job_id'::uuid, :'stop_claim_token'::uuid, 0, 0, null,
  :'stop_stop_reason'::text
) \gset completed_

select is(
  :'completed_outcome'::text, 'evaluating',
  'the scan moves to evaluating rather than completing outright, since awaiting rows exist'
);

select is(
  (select status::text from app.sourcing_runs where id = :'completed_run_id'::uuid),
  'evaluating', 'the run row itself reads evaluating'
);

select ok(
  exists (
    select 1 from app.job_runs
    where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'completed_run_id'::uuid
  ),
  'an evaluate-sourcing-run-v1 job was appended'
);

select ok(
  exists (
    select 1 from app.outbox_events
    where event_type = 'provena/sourcing-run.evaluation.requested.v1'
      and aggregate_id = :'completed_run_id'::uuid
  ),
  'an IDs-only evaluation-requested outbox row was appended in the same transaction'
);

select id as evaluation_job_id from app.job_runs
where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'completed_run_id'::uuid
\gset eval_

-- ---------------------------------------------------------------------------
-- begin_sourcing_run_evaluation_unchecked: materializes both criteria kinds
-- and cohorts the run's awaiting rows (never its already-filtered one).
-- ---------------------------------------------------------------------------

select outcome, run_id, batch_count
from private.begin_sourcing_run_evaluation(:'eval_evaluation_job_id'::uuid)
\gset begin_run_

select is(
  :'begin_run_outcome'::text || ':' || :'begin_run_batch_count'::integer,
  'claimed:1',
  'the evaluation claims one batch for the five awaiting rows'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.strategy_criteria
    where strategy_version_id = '00000000-0000-4000-8000-000000017908'
      and (criterion_key like 'judgement|%' or criterion_key like 'requirement|%')
  ),
  2,
  'both the requirement and the preference judgement criteria are materialized'
);

select is(
  (
    select effect || ':' || weight_label || ':' || weight::text from app.strategy_criteria
    where strategy_version_id = '00000000-0000-4000-8000-000000017908'
      and criterion_key = 'requirement|has worked on payments infrastructure'
  ),
  'hard_exclude:low:0.0000',
  'a requirement criterion materializes as a hard_exclude row, unread by weight'
);

select cohort.original_result_ids as cohort_ids
from app.sourcing_judgement_batches as cohort
where cohort.evaluation_job_id = :'eval_evaluation_job_id'::uuid and cohort.batch_index = 0
\gset

select ok(
  :'cohort_ids' is not null
    and pg_catalog.array_length(:'cohort_ids'::uuid[], 1) = 5
    and :'eligible_id'::uuid = any(:'cohort_ids'::uuid[])
    and :'hidden_id'::uuid <> all(:'cohort_ids'::uuid[]),
  'the batch cohorts exactly the five awaiting rows, never the already-filtered one'
);

-- ---------------------------------------------------------------------------
-- Pre-settle races: an independent Candidacy opens for the "duplicate" row's
-- person, and the Company suppresses the "suppressed" row's person.
-- ---------------------------------------------------------------------------

select outcome, candidacy_id
from private.open_candidacy(
  '00000000-0000-4000-8000-000000017904', :'duplicate_person_id'::uuid,
  'system'::app.actor_kind, null, null, null, null,
  'manual_test_fixture', pg_catalog.gen_random_uuid(),
  pg_catalog.transaction_timestamp(), pg_catalog.gen_random_uuid(),
  '{}'::jsonb
) \gset raced_

select is(:'raced_outcome'::text, 'opened', 'the independent racing Candidacy opens ahead of settle');

insert into app.company_suppressions (
  company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000017903', :'suppressed_person_id'::uuid,
  'manual', 'cpl_manual', true, 'member'::app.actor_kind,
  '00000000-0000-4000-8000-000000017902'
);

-- ---------------------------------------------------------------------------
-- begin_sourcing_judgement_batch: role, requirementId, reasoningEffort,
-- runKind and each row's staged evidence and provisional band/score.
-- ---------------------------------------------------------------------------

select outcome, ai_run_id, claim_token, attempt_number, model,
  reasoning_effort, run_kind, criteria_json, rows_json
from private.begin_sourcing_judgement_batch(:'eval_evaluation_job_id'::uuid, 0)
\gset batch_

select is(:'batch_outcome'::text, 'claimed', 'the batch claims for judging');
select is(:'batch_run_kind'::text, 'checklist', 'the batch reports run_kind checklist');
select is(:'batch_model'::text, 'gpt-6-sol', 'the batch resolves the active v2 judge prompt''s model');
select is(:'batch_reasoning_effort'::text, 'medium', 'the batch carries the prompt''s stored reasoning effort');

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'batch_criteria_json'::jsonb) criterion(value)
    where criterion.value ->> 'role' = 'requirement'
      and criterion.value ->> 'requirementId' = 'payments-infra'
  ),
  1,
  'the requirement criterion carries role requirement and its own requirement id'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'batch_criteria_json'::jsonb) criterion(value)
    where criterion.value ->> 'role' = 'preference'
      and (criterion.value ->> 'requirementId') is null
  ),
  1,
  'the preference criterion carries role preference and no requirement id'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'batch_rows_json'::jsonb) row_value(value)
    where row_value.value ->> 'resultId' = :'eligible_id'::text
      and row_value.value -> 'codeChecklistEvidence' -> 'requirements' -> 1 ->> 'status' = 'pending_judgement'
      and row_value.value ->> 'provisionalBand' = 'match'
      and (row_value.value ->> 'provisionalMatchScore')::numeric = 60
  ),
  1,
  'the eligible row carries its staged code evidence and provisional band/score'
);

-- ---------------------------------------------------------------------------
-- settle_sourcing_judgement_batch: settles four of the five rows -- one
-- admitted (met), one judged Hidden (not), one re-checked duplicate, one
-- re-checked suppressed -- leaving the fifth (exhausted) unjudged for
-- finalize to fail closed on.
-- ---------------------------------------------------------------------------

select criterion.value ->> 'strategyCriterionId' as preference_criterion_id
from pg_catalog.jsonb_array_elements(:'batch_criteria_json'::jsonb) criterion(value)
where criterion.value ->> 'role' = 'preference'
\gset pref_

select criterion.value ->> 'strategyCriterionId' as requirement_criterion_id
from pg_catalog.jsonb_array_elements(:'batch_criteria_json'::jsonb) criterion(value)
where criterion.value ->> 'role' = 'requirement'
\gset pref_

-- T1 (PRO-308), M1 (PRO-316), PRO-343: the settle door admits evidence v3 to
-- v7 only. The eligible row below settles as v6 while the other rows stay v3 or v5,
-- as a batch staged before the deploy would; a v8 row is refused whole.
select throws_ok(
  pg_catalog.format(
    $sql$select * from private.settle_sourcing_judgement_batch(
      %L::uuid, 0, %L::uuid, %L::uuid,
      '[{"resultId":"%s","band":"hidden","checklistEvidenceJson":{"schemaVersion":8,"closeness":0,"judgement":{"state":"complete"},"requirements":[]},"score":null,"tier":null,"assessments":[]}]'::jsonb,
      '{"expectedCount":5,"validCount":1,"missingCount":4,"invalidCount":0,"reasons":{"response_incomplete":4}}'::jsonb,
      'provider_refused', false, 0, 0, 0)$sql$,
    :'eval_evaluation_job_id', :'batch_ai_run_id', :'batch_claim_token', :'eligible_id'
  ),
  '22023',
  'invalid_sourcing_batch_candidate',
  'a schemaVersion 8 settle row is refused'
);

select (
    '[' ||
    pg_catalog.format(
      '{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":6,"closeness":1,"evaluatorVersion":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null,"years":null,"estimatedAge":null,"graduationYear":null,"companyHeadcount":null,"ageBasis":null,"inferredGender":null,"companyStage":null,"stageMeasured":null,"companyRoundOn":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null,"years":null,"estimatedAge":null,"graduationYear":null,"companyHeadcount":null,"ageBasis":null,"inferredGender":null,"companyStage":null,"stageMeasured":null,"companyRoundOn":null},"judgement":{"verdict":"met","explanation":"Led the payments integrations team for two years."}}]},"score":90,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement met."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Clear evidence of ambition."}]}',
      :'eligible_id', :'pref_requirement_criterion_id', :'pref_preference_criterion_id'
    ) || ',' ||
    pg_catalog.format(
      '{"resultId":"%s","band":"hidden","checklistEvidenceJson":{"schemaVersion":5,"closeness":0,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"fail","closeness":0,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"not","explanation":"No payments-related work in the profile."}}]},"score":null,"tier":null,"assessments":[]}',
      :'willhide_id'
    ) || ',' ||
    pg_catalog.format(
      '{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Built the payments platform."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement met."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Clear evidence of ambition."}]}',
      :'duplicate_id', :'pref_requirement_criterion_id', :'pref_preference_criterion_id'
    ) || ',' ||
    pg_catalog.format(
      '{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement met."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Clear evidence of ambition."}]}',
      :'suppressed_id', :'pref_requirement_criterion_id', :'pref_preference_criterion_id'
    ) ||
    ']'
  )::jsonb as settle_rows
\gset

select throws_ok(
  pg_catalog.format(
    $sql$select * from private.settle_sourcing_judgement_batch(
      %L::uuid, 0, %L::uuid, %L::uuid, %L::jsonb,
      '{"expectedCount":5,"validCount":1,"missingCount":4,"invalidCount":0,"reasons":{"response_incomplete":4}}'::jsonb,
      'provider_refused', false, 0, 0, 0, 1)$sql$,
    :'eval_evaluation_job_id', :'batch_ai_run_id', :'batch_claim_token',
    pg_catalog.jsonb_build_array((:'settle_rows'::jsonb -> 0) #- '{checklistEvidenceJson,evaluatorVersion}')
  ),
  '23514', null,
  'a v6 settle row without an evaluatorVersion is refused by the evaluation constraint'
);

select outcome, scored_count
from private.settle_sourcing_judgement_batch(
  :'eval_evaluation_job_id'::uuid, 0, :'batch_ai_run_id'::uuid, :'batch_claim_token'::uuid,
  :'settle_rows'::jsonb,
  '{"expectedCount":5,"validCount":4,"missingCount":1,"invalidCount":0,"reasons":{"response_incomplete":1}}'::jsonb,
  'provider_refused', false, 900, 400, 0, 1
) \gset settle_batch_

select is(:'settle_batch_outcome'::text, 'settled', 'the partial batch settles');
select is(:'settle_batch_scored_count'::integer, 4, 'four of the five rows were processed');

select is(
  (
    select (output_json ->> 'projectionVersion') || ':' || (output_json ->> 'settlementHash' is not null)::text
    from app.ai_runs where id = :'batch_ai_run_id'::uuid
  ),
  '1:true',
  'the judgement run records the projection version beside its settlement hash'
);

select is(
  (
    select outcome from private.settle_sourcing_judgement_batch(
      :'eval_evaluation_job_id'::uuid, 0, :'batch_ai_run_id'::uuid, :'batch_claim_token'::uuid,
      :'settle_rows'::jsonb,
      '{"expectedCount":5,"validCount":4,"missingCount":1,"invalidCount":0,"reasons":{"response_incomplete":1}}'::jsonb,
      'provider_refused', false, 900, 400, 0
    )
  ),
  'replayed',
  'an 11-argument replay of the 12-argument settlement reads as replayed'
);

select is(
  (
    select b.status from app.sourcing_judgement_batches b
    where b.evaluation_job_id = :'eval_evaluation_job_id'::uuid and b.batch_index = 0
  ),
  'exhausted',
  'the batch settles exhausted -- one row was never resolved and the failure was not retryable'
);

select is(
  (
    select eligibility || ':' || (candidacy_id is not null)::text
    from app.sourcing_run_results where id = :'eligible_id'::uuid
  ),
  'eligible:true',
  'the "met" verdict admits the row -- a Candidacy is opened'
);

select is(
  (
    select evaluation_kind || ':' || (ai_run_id is not null)::text || ':' || tier::text
      || ':' || (checklist_evidence_json -> 'judgement' ->> 'state')
    from app.candidate_evaluations where sourcing_run_result_id = :'eligible_id'::uuid
  ),
  'checklist:true:1:complete',
  'the admitted row''s checklist evaluation is judged -- ai_run_id set, evidence complete'
);

select is(
  (
    select (checklist_evidence_json ->> 'schemaVersion') || ':'
      || (checklist_evidence_json -> 'requirements' -> 0 -> 'evidence' ? 'companyRoundOn')::text
      || ':' || (checklist_evidence_json ->> 'evaluatorVersion')
    from app.candidate_evaluations where sourcing_run_result_id = :'eligible_id'::uuid
  ),
  '6:true:1',
  'the row settled as v6 is stored as v6 with its evaluator version'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.criterion_evaluations ce
    join app.candidate_evaluations cand on cand.id = ce.candidate_evaluation_id
    where cand.sourcing_run_result_id = :'eligible_id'::uuid
  ),
  2,
  'settle writes a criterion_evaluations row for the requirement and for the preference'
);

select is(
  (
    select eligibility || ':' || band || ':' || (candidacy_id is null)::text
      || ':' || exclusion_reason
    from app.sourcing_run_results where id = :'willhide_id'::uuid
  ),
  'filtered:hidden:true:checklist_hidden',
  'a "not" verdict on the judgement requirement hides the row -- no Candidacy'
);

select ok(
  not exists (
    select 1 from app.candidate_evaluations where sourcing_run_result_id = :'willhide_id'::uuid
  ),
  'the judged-hidden row never gets an evaluation'
);

-- ---------------------------------------------------------------------------
-- PRO-494: the verdicts of a judged Hidden row are kept, never profile text.
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.sourcing_run_results'::regclass
      and column_row.attname = 'hidden_judgement_evidence_json'
      and column_row.attnum > 0
      and not column_row.attisdropped
      and not column_row.attnotnull
  ) and exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.sourcing_run_results'::regclass
      and conname = 'sourcing_run_results_hidden_judgement_check'
  ),
  'sourcing_run_results carries a nullable hidden_judgement_evidence_json and its check'
);

select is(
  (select hidden_judgement_evidence_json
    from app.sourcing_run_results where id = :'willhide_id'::uuid),
  '{"schemaVersion":1,"requirements":[{"id":"payments-infra","status":"fail","verdict":"not","explanation":"No payments-related work in the profile."}]}'::jsonb,
  'a judged Hidden row keeps the assessed requirement''s status, verdict and explanation, and nothing else'
);

select ok(
  (select hidden_judgement_evidence_json is null
    from app.sourcing_run_results where id = :'hidden_id'::uuid),
  'a row the code rules hid keeps no judged verdicts'
);

select is(
  (select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'claim_run_id'::uuid
      and band is distinct from 'hidden'
      and hidden_judgement_evidence_json is not null),
  0,
  'a row that is not hidden never carries hidden verdicts'
);

select throws_ok(
  pg_catalog.format(
    $sql$update app.sourcing_run_results
      set hidden_judgement_evidence_json = '{"schemaVersion":1,"requirements":[]}'::jsonb
      where id = %L::uuid$sql$,
    :'eligible_id'
  ),
  '23514',
  null,
  'hidden verdicts on a row that is not hidden are refused'
);

select throws_ok(
  pg_catalog.format(
    $sql$update app.sourcing_run_results
      set hidden_judgement_evidence_json = '{"schemaVersion":2,"requirements":[]}'::jsonb
      where id = %L::uuid$sql$,
    :'willhide_id'
  ),
  '23514',
  null,
  'hidden verdicts of another schema version are refused'
);

select person_id as willhide_person_id
from app.sourcing_run_results where id = :'willhide_id'::uuid \gset

reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select outcome, hidden_count, row_json, has_next
from private.load_sourcing_run_hidden_verdicts(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid, null, 10
) \gset hv_

select is(
  :'hv_outcome'::text || ':' || :'hv_hidden_count'::text || ':' || :'hv_has_next'::text,
  'loaded:1:f',
  'the hidden verdicts read lists the one judged Hidden row of the run'
);

select is(
  :'hv_row_json'::jsonb,
  pg_catalog.jsonb_build_object(
    'personId', :'willhide_person_id'::uuid,
    'requirements', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'explanation', 'No payments-related work in the profile.',
      'id', 'payments-infra',
      'label', 'Worked on payments infrastructure',
      'status', 'fail',
      'verdict', 'not'
    )),
    'resultId', :'willhide_id'::uuid
  ),
  'the row is the person id, the result id and the requirement with its label, verdict and explanation, and no name or profile text'
);

select is(
  (select outcome from private.load_sourcing_run_hidden_verdicts(
    pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000017901',
    '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid, null, 10)),
  'actor_forbidden',
  'the hidden verdicts read refuses a Member who does not exist'
);

select is(
  (select outcome from private.load_sourcing_run_hidden_verdicts(
    '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
    pg_catalog.gen_random_uuid(), :'claim_run_id'::uuid, null, 10)),
  'run_not_found',
  'the hidden verdicts read finds no run under another Role'
);

select is(
  (select pg_catalog.count(*)::integer from private.load_sourcing_run_hidden_verdicts(
    '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
    '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid,
    :'willhide_id'::uuid, 10) where row_json is not null),
  0,
  'a page after the last result id is empty'
);

select throws_ok(
  pg_catalog.format(
    $sql$select * from private.load_sourcing_run_hidden_verdicts(
      %L::uuid, %L::uuid, %L::uuid, %L::uuid, null, 101)$sql$,
    '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
    '00000000-0000-4000-8000-000000017904', :'claim_run_id'
  ),
  '22023',
  null,
  'a page limit above 100 is refused'
);

reset role;

select ok(
  pg_catalog.has_function_privilege('provena_web',
    'private.load_sourcing_run_hidden_verdicts(uuid,uuid,uuid,uuid,uuid,integer)', 'execute')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.load_sourcing_run_hidden_verdicts(uuid,uuid,uuid,uuid,uuid,integer)', 'execute')
  and not pg_catalog.has_function_privilege('anon',
    'private.load_sourcing_run_hidden_verdicts(uuid,uuid,uuid,uuid,uuid,integer)', 'execute')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.sourcing_hidden_judgement_evidence(jsonb)', 'execute'),
  'only the web runs the hidden verdicts read, and no runtime runs the projection helper'
);

set local role provena_migrator;

select is(
  (select eligibility from app.sourcing_run_results where id = :'duplicate_id'::uuid),
  'duplicate',
  'settle re-checks duplicate fresh -- the row that raced ahead of it wins, regardless of its "met" verdict'
);

select ok(
  not exists (
    select 1 from app.candidate_evaluations where sourcing_run_result_id = :'duplicate_id'::uuid
  ),
  'a settle-time duplicate is resolved, not judged -- it gets no evaluation'
);

select is(
  (select eligibility from app.sourcing_run_results where id = :'suppressed_id'::uuid),
  'suppressed',
  'settle re-checks suppression fresh -- a Company suppression applied after persist still wins'
);

select ok(
  not exists (
    select 1 from app.candidate_evaluations where sourcing_run_result_id = :'suppressed_id'::uuid
  ),
  'a settle-time suppression is resolved, not judged -- it gets no evaluation'
);

select is(
  (select eligibility from app.sourcing_run_results where id = :'exhausted_id'::uuid),
  'awaiting_judgement',
  'the row the batch never reached is still awaiting_judgement when finalize runs'
);

-- ---------------------------------------------------------------------------
-- finalize_sourcing_run_evaluation: a checklist run with an unjudged row
-- fails closed -- sourcing_scoring_incomplete on the run and the job, the
-- row left awaiting_judgement with no Candidacy and no evaluation -- rather
-- than admitting it on its provisional band.
-- ---------------------------------------------------------------------------

select outcome, run_id, scored_count, eligible_count
from private.finalize_sourcing_run_evaluation(:'eval_evaluation_job_id'::uuid)
\gset finalize_

select is(
  :'finalize_outcome'::text || ':' || :'finalize_scored_count'::text || ':'
    || :'finalize_eligible_count'::text,
  'failed:1:2',
  'finalize fails a checklist run short of coverage, reporting one judged row of two eligible'
);

select is(
  (select status::text || ':' || coalesce(failure_code, 'null') from app.sourcing_runs
    where id = :'completed_run_id'::uuid),
  'failed:sourcing_scoring_incomplete',
  'the run reads failed with sourcing_scoring_incomplete, never completed on a provisional band'
);

select is(
  (
    select eligibility || ':' || (candidacy_id is null)::text
      || ':' || (code_checklist_evidence_json is not null)::text
    from app.sourcing_run_results where id = :'exhausted_id'::uuid
  ),
  'awaiting_judgement:true:true',
  'the never-judged row stays awaiting_judgement with no Candidacy, its staged code evidence kept for the retry'
);

select ok(
  not exists (
    select 1 from app.candidate_evaluations where sourcing_run_result_id = :'exhausted_id'::uuid
  ),
  'no fallback evaluation is written for the never-judged row'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'claim_run_id'::uuid and eligibility = 'awaiting_judgement'
  ),
  1,
  'exactly the one never-judged row remains awaiting_judgement'
);

select is(
  (
    select status::text || ':' || error_code || ':' || (output_summary_json ->> 'eligibleCount')
      || ':' || (output_summary_json ->> 'scoredCount')
      || ':' || (output_summary_json ->> 'missingCount')
    from app.job_runs where id = :'eval_evaluation_job_id'::uuid
  ),
  'failed:sourcing_scoring_incomplete:2:1:1',
  'the evaluation job fails with sourcing_scoring_incomplete and reports the one missing row'
);

select run_json, rows_json
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'all'
) \gset failed_page_

select is(
  (:'failed_page_run_json'::jsonb ->> 'status') || ':'
    || (:'failed_page_run_json'::jsonb ->> 'failureCode') || ':'
    || (:'failed_page_run_json'::jsonb ->> 'pendingJudgementCount') || ':'
    || (:'failed_page_run_json'::jsonb ->> 'missingCount'),
  'failed:sourcing_scoring_incomplete:1:1',
  'the results page still loads the scoring-incomplete run and reports one row pending judgement'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'failed_page_rows_json'::jsonb) row_value(value)
    where (row_value.value ->> 'notFullyScored')::boolean
  ),
  0,
  'no row reads notFullyScored -- the fallback form is never written'
);

select is(
  (
    select pg_catalog.string_agg(
      (row_value.value ->> 'resultId') || ':' || (row_value.value ->> 'scoringState'), ','
    )
    from pg_catalog.jsonb_array_elements(:'failed_page_rows_json'::jsonb) row_value(value)
    where row_value.value ->> 'scoringState' is not null
  ),
  :'exhausted_id'::text || ':pending',
  'exactly the never-judged row shows a pending scoringState on the failed run'
);

select eligible_count, scored_count, missing_count, inconsistent_evidence
from private.sourcing_run_evaluation_coverage(:'claim_run_id'::uuid)
\gset failed_cov_

select is(
  :'failed_cov_eligible_count'::text || ':' || :'failed_cov_scored_count'::text || ':'
    || :'failed_cov_missing_count'::text || ':' || :'failed_cov_inconsistent_evidence'::text,
  '2:1:1:f',
  'coverage counts the awaiting row as eligible and missing, with no inconsistent evidence'
);

-- ---------------------------------------------------------------------------
-- request_sourcing_run_rescore repairs the failed run: a second evaluation
-- job cohorts exactly the awaiting row, which is judged and admitted, and
-- finalize then completes the run with exact coverage.
-- ---------------------------------------------------------------------------

select outcome, job_id
from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid,
  :'eval_evaluation_job_id'::uuid, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()
) \gset repair_

select is(:'repair_outcome'::text, 'created', 'the scoring-incomplete checklist run re-enqueues an evaluation job');

select is(
  (select attempt_number::text || ':' || status::text from app.job_runs where id = :'repair_job_id'::uuid),
  '2:pending',
  'the repair evaluation job is attempt 2 and pending'
);

select is(
  (select status::text || ':' || coalesce(failure_code, 'null') from app.sourcing_runs
    where id = :'claim_run_id'::uuid),
  'evaluating:null',
  'the repaired run re-enters evaluating with its failure code cleared'
);

select outcome, batch_count
from private.begin_sourcing_run_evaluation(:'repair_job_id'::uuid)
\gset repair_begin_

select is(
  :'repair_begin_outcome'::text || ':' || :'repair_begin_batch_count'::integer,
  'claimed:1',
  'the repair evaluation claims one batch for the one awaiting row'
);

select is(
  (
    select cohort.original_result_ids
    from app.sourcing_judgement_batches as cohort
    where cohort.evaluation_job_id = :'repair_job_id'::uuid and cohort.batch_index = 0
  ),
  array[:'exhausted_id'::uuid],
  'the repair batch cohorts exactly the never-judged row'
);

select outcome, ai_run_id, claim_token, attempt_number
from private.begin_sourcing_judgement_batch(:'repair_job_id'::uuid, 0)
\gset repair_batch_

select is(
  :'repair_batch_outcome'::text || ':' || :'repair_batch_attempt_number'::text,
  'claimed:1',
  'the repair batch claims a first attempt of its own'
);

-- The eligible row's v6 settle row, re-addressed to the never-judged row.
select pg_catalog.jsonb_build_array(
  pg_catalog.jsonb_set(
    :'settle_rows'::jsonb -> 0, '{resultId}', pg_catalog.to_jsonb(:'exhausted_id'::text)
  )
) as repair_rows
\gset

select outcome, scored_count
from private.settle_sourcing_judgement_batch(
  :'repair_job_id'::uuid, 0, :'repair_batch_ai_run_id'::uuid, :'repair_batch_claim_token'::uuid,
  :'repair_rows'::jsonb,
  '{"expectedCount":1,"validCount":1,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 300, 150, 0, 1
) \gset repair_settle_

select is(
  :'repair_settle_outcome'::text || ':' || :'repair_settle_scored_count'::integer,
  'settled:1',
  'the repair batch settles its one row as judged'
);

select is(
  (
    select b.status from app.sourcing_judgement_batches b
    where b.evaluation_job_id = :'repair_job_id'::uuid and b.batch_index = 0
  ),
  'settled',
  'the repair batch settles -- no row of it is left unresolved'
);

select outcome, run_id, scored_count, eligible_count
from private.finalize_sourcing_run_evaluation(:'repair_job_id'::uuid)
\gset repaired_

select is(
  :'repaired_outcome'::text || ':' || :'repaired_scored_count'::text || ':'
    || :'repaired_eligible_count'::text,
  'completed:2:2',
  'finalize completes the repaired checklist run with exact coverage'
);

select is(
  (select status::text || ':' || coalesce(failure_code, 'null') from app.sourcing_runs
    where id = :'completed_run_id'::uuid),
  'completed:null',
  'the repaired run settles completed with no failure code'
);

select is(
  (
    select attempt_number::text || ':' || status::text || ':' || (output_summary_json ->> 'missingCount')
    from app.job_runs where id = :'repair_job_id'::uuid
  ),
  '2:succeeded:0',
  'the repair job succeeds with no missing row'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'claim_run_id'::uuid and eligibility = 'awaiting_judgement'
  ),
  0,
  'no row remains awaiting_judgement once the repaired run has finalized'
);

select is(
  (
    select eligibility || ':' || (candidacy_id is not null)::text
    from app.sourcing_run_results where id = :'exhausted_id'::uuid
  ),
  'eligible:true',
  'the retried row is admitted by its judge verdict -- a Candidacy is opened'
);

select is(
  (
    select (ai_run_id = :'repair_batch_ai_run_id'::uuid)::text || ':'
      || (checklist_evidence_json -> 'judgement' ->> 'state')
      || ':' || score::text || ':' || tier::text
    from app.candidate_evaluations where sourcing_run_result_id = :'exhausted_id'::uuid
  ),
  'true:complete:90.0000:1',
  'the retried row''s evaluation is judged -- the repair batch''s ai_run_id, judgement complete, the judge''s own score and band'
);

select run_json, rows_json
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'all'
) \gset final_page_

select is(
  :'final_page_run_json'::jsonb ->> 'pendingJudgementCount', '0',
  'the run summary reports zero rows still pending judgement'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'final_page_rows_json'::jsonb) row_value(value)
    where (row_value.value ->> 'notFullyScored')::boolean
      or row_value.value ->> 'scoringState' is not null
  ),
  0,
  'no row reads notFullyScored or a pending scoringState once the repaired run has finalized'
);

-- ---------------------------------------------------------------------------
-- Coverage requires the judged evaluation.
-- ---------------------------------------------------------------------------

select eligible_count, scored_count, missing_count, inconsistent_evidence
from private.sourcing_run_evaluation_coverage(:'claim_run_id'::uuid)
\gset cov_

select is(
  :'cov_eligible_count'::text || ':' || :'cov_scored_count'::text || ':'
    || :'cov_missing_count'::text || ':' || :'cov_inconsistent_evidence'::text,
  '2:2:0:f',
  'two judged evaluations read complete'
);

-- candidate_evaluations_kind_check ties ai_run_id to a complete judgement,
-- so the code-only shape (no AI run, judgement state none) is reproduced in
-- one statement.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.candidate_evaluations
set ai_run_id = null,
  checklist_evidence_json = pg_catalog.jsonb_set(checklist_evidence_json, '{judgement,state}', '"none"')
where sourcing_run_result_id = :'exhausted_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'exhausted_id'::uuid), false,
  'a code-only checklist evaluation (no AI run, judgement state none) on a judgement version reads incomplete'
);

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.candidate_evaluations
set ai_run_id = :'repair_batch_ai_run_id'::uuid,
  checklist_evidence_json = pg_catalog.jsonb_set(checklist_evidence_json, '{judgement,state}', '"complete"')
where sourcing_run_result_id = :'exhausted_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'exhausted_id'::uuid), true,
  'restoring the AI run and its complete judgement makes the evaluation complete again'
);

create temporary table saved_requirement_criterion as
select criterion.* from app.criterion_evaluations criterion
join app.candidate_evaluations cand on cand.id = criterion.candidate_evaluation_id
where cand.sourcing_run_result_id = :'eligible_id'::uuid
  and criterion.strategy_criterion_id = :'pref_requirement_criterion_id'::uuid;

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
delete from app.criterion_evaluations criterion
using app.candidate_evaluations cand
where cand.id = criterion.candidate_evaluation_id
  and cand.sourcing_run_result_id = :'eligible_id'::uuid
  and criterion.strategy_criterion_id = :'pref_requirement_criterion_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'eligible_id'::uuid), false,
  'a judged evaluation missing the requirement criterion row reads incomplete'
);

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.criterion_evaluations select * from saved_requirement_criterion;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'eligible_id'::uuid), true,
  'restoring the requirement criterion row makes the judged evaluation complete again'
);

select is(
  (select judgement_criteria_count from (
    select (run_json ->> 'judgementCriteriaCount')::integer as judgement_criteria_count
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
      '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid, 1, 25,
      null, 'all', 'all', 'all')) counted),
  2,
  'the results page reports both judgement criteria through the shared helper'
);

-- A completed, fully judged checklist run has nothing to repair, and a
-- caller still holding the superseded evaluation job id is told so.
select outcome
from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid,
  :'repair_job_id'::uuid, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()
) \gset repair_done_

select is(:'repair_done_outcome'::text, 'already_complete',
  'a completed, fully judged checklist run answers already_complete');

select outcome
from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid,
  :'eval_evaluation_job_id'::uuid, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()
) \gset repair_stale_

select is(:'repair_stale_outcome'::text, 'conflict',
  'a rescore naming the superseded evaluation job answers conflict');

-- ---------------------------------------------------------------------------
-- Find N more on a judged run carries ai_run_id and the criterion rows.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', '00000000-0000-4000-8000-000000017908',
  0, 100, null, 'r-judged-continuation', pg_catalog.gen_random_uuid(),
  50, 30000, :'claim_run_id'::uuid, current_date
) \gset jc_

select is(:'jc_outcome'::text, 'created', 'continuing a judged parent run succeeds');

select is(
  (
    select pg_catalog.count(*)::integer from app.candidate_evaluations cand
    join app.sourcing_run_results rr on rr.id = cand.sourcing_run_result_id
    where rr.sourcing_run_id = :'jc_run_id'::uuid and cand.ai_run_id is not null
  ),
  2,
  'both carried judged evaluations keep their ai_run_id'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.criterion_evaluations criterion
    join app.candidate_evaluations cand on cand.id = criterion.candidate_evaluation_id
    join app.sourcing_run_results rr on rr.id = cand.sourcing_run_result_id
    where rr.sourcing_run_id = :'jc_run_id'::uuid
  ),
  4,
  'each carried evaluation keeps its requirement and preference criterion rows'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.sourcing_run_evaluation_coverage(:'jc_run_id'::uuid)
    where missing_count = 0 and scored_count = 2
  ),
  1,
  'both carried judged evaluations are complete on the child run'
);

select outcome from private.dead_letter_sourcing_scan(:'jc_job_id'::uuid) \gset jc_dead_

-- ---------------------------------------------------------------------------
-- A tuning rescore of a judgement version enters evaluating.
-- ---------------------------------------------------------------------------

select outcome, rescore_run_id, rescore_job_id
from private.save_sourcing_checklist_tuning(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904',
  (select lock_version from app.strategies where id = '00000000-0000-4000-8000-000000017907'),
  '00000000-0000-4000-8000-000000017908'::uuid,
  '{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[{"kind":"judgement","text":"Seems ambitious","weight":"high","signal":null,"values":null,"companyIds":null,"min":null,"max":null}],"requirements":[{"id":"employer-acme","label":"Worked at Acme","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"},{"id":"payments-infra","label":"Worked on payments infrastructure","rule":{"kind":"judgement","text":"has worked on payments infrastructure"},"allowance":{"min":null,"max":null},"origin":"agent"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Payments judgement requirement', 'One judgement preference, high',
  'Tuning the preference weight.', 'judged-tuning-1', pg_catalog.gen_random_uuid()
) \gset jt_

select is(:'jt_outcome'::text, 'saved', 'a tuning edit on a judgement version saves and requests a rescore');

select outcome, claim_token from private.claim_sourcing_rescore(:'jt_rescore_job_id'::uuid) \gset jt_claim_

select outcome, persisted_count
from private.persist_sourcing_rescore_chunk(
  :'jt_rescore_job_id'::uuid, :'jt_claim_claim_token'::uuid, 0,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('sourcingRunResultId', :'hidden_id'::uuid, 'band', 'hidden',
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', '{"schemaVersion":3,"closeness":0,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}'::jsonb),
    pg_catalog.jsonb_build_object('sourcingRunResultId', :'eligible_id'::uuid, 'band', 'match', 'matchScore', 60,
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', '{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}'::jsonb),
    pg_catalog.jsonb_build_object('sourcingRunResultId', :'willhide_id'::uuid, 'band', 'hidden',
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', '{"schemaVersion":3,"closeness":0,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}'::jsonb),
    pg_catalog.jsonb_build_object('sourcingRunResultId', :'duplicate_id'::uuid, 'band', 'hidden',
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', '{"schemaVersion":3,"closeness":0,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}'::jsonb),
    pg_catalog.jsonb_build_object('sourcingRunResultId', :'suppressed_id'::uuid, 'band', 'hidden',
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', '{"schemaVersion":3,"closeness":0,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}'::jsonb),
    pg_catalog.jsonb_build_object('sourcingRunResultId', :'exhausted_id'::uuid, 'band', 'match', 'matchScore', 60,
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', '{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}'::jsonb)
  ),
  '[{"id":"employer-acme","passedCount":6}]'::jsonb
) \gset jt_persist_

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'jt_rescore_run_id'::uuid and eligibility = 'awaiting_judgement'
  ),
  2,
  'the rescore stages its code survivors awaiting judgement again'
);

select outcome from private.complete_sourcing_rescore(
  :'jt_rescore_job_id'::uuid, :'jt_claim_claim_token'::uuid
) \gset jt_done_

select is(
  :'jt_done_outcome'::text || ':' || (
    select status::text from app.sourcing_runs where id = :'jt_rescore_run_id'::uuid),
  'evaluating:evaluating',
  'completing the rescore of a judgement version enters evaluating'
);

select is(
  (select pg_catalog.count(*)::integer from app.job_runs
    where job_type = 'evaluate-sourcing-run-v1' and idempotency_key = :'jt_rescore_run_id'::text),
  1,
  'the rescore run gets one evaluation job'
);

-- ---------------------------------------------------------------------------
-- A checklist run stuck in evaluating is visible to coverage and repairable.
-- ---------------------------------------------------------------------------

select id as stuck_job_id from app.job_runs
where job_type = 'evaluate-sourcing-run-v1' and idempotency_key = :'jt_rescore_run_id'::text
\gset jt_

select is(
  (select missing_count from private.sourcing_run_evaluation_coverage(:'jt_rescore_run_id'::uuid)),
  2,
  'awaiting_judgement rows count as eligible and missing in coverage'
);

select outcome from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', :'jt_rescore_run_id'::uuid,
  :'jt_stuck_job_id'::uuid, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()
) \gset stuck_fresh_

select is(:'stuck_fresh_outcome'::text, 'run_active', 'a recently active evaluation job is not re-enqueued');

update app.job_runs
set created_at = pg_catalog.clock_timestamp() - interval '1 hour',
  heartbeat_at = pg_catalog.clock_timestamp() - interval '1 hour'
where id = :'jt_stuck_job_id'::uuid;

select outcome, job_id from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', :'jt_rescore_run_id'::uuid,
  :'jt_stuck_job_id'::uuid, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()
) \gset stuck_repair_

select is(:'stuck_repair_outcome'::text, 'created', 'a stuck evaluating checklist run re-enqueues an evaluation job');

select is(
  (select attempt_number::text || ':' || status::text from app.job_runs where id = :'stuck_repair_job_id'::uuid),
  '2:pending',
  'the successor evaluation job is attempt 2 and pending'
);

select is(
  (select pg_catalog.count(*)::integer from app.candidate_evaluations ce
    join app.sourcing_run_results rr on rr.id = ce.sourcing_run_result_id
    where rr.sourcing_run_id = :'jt_rescore_run_id'::uuid and rr.band is not null
      and ce.evaluation_kind <> 'checklist'),
  0,
  'the deterministic backfill never writes to a banded checklist row'
);

-- PRO-494: redacting the snapshot of a judged Hidden row nulls its explanations
-- and keeps the verdict words.
select ok(
  (select redacted_count from private.redact_expired_filtered_profile_snapshots(
    250, pg_catalog.clock_timestamp() + interval '400 days')) >= 1,
  'the redaction pass redacts the snapshots only filtered rows reference'
);

select is(
  (select hidden_judgement_evidence_json
    from app.sourcing_run_results where id = :'willhide_id'::uuid),
  '{"schemaVersion":1,"requirements":[{"id":"payments-infra","status":"fail","verdict":"not","explanation":null}]}'::jsonb,
  'redaction nulls the explanation and keeps the status and the verdict'
);

select is(
  (select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'claim_run_id'::uuid
      and hidden_judgement_evidence_json is not null
      and hidden_judgement_evidence_json::text like '%No payments-related work%'),
  0,
  'no kept explanation outlives its redacted profile'
);

select * from finish();
rollback;
