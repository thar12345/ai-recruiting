-- S6 (PRO-305): AI-judged requirements and preferences, only on survivors.
-- Proves the awaiting_judgement eligibility, the shared judgement-criteria
-- helper, admit_checklist_survivor's fresh duplicate/suppression re-check at
-- settle, a judged Hidden verdict, the "not fully scored" finalize fallback,
-- and that awaiting rows cannot be reviewed.
begin;

select plan(71);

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
    -- never resolves it (a permanently failed batch), so finalize admits
    -- it on its provisional band with the "not fully scored" fallback.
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
-- re-checked suppressed -- leaving the fifth (exhausted) for finalize.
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
-- v6 only. The eligible row below settles as v6 while the other rows stay v3 or v5,
-- as a batch staged before the deploy would; a v7 row is refused whole.
select throws_ok(
  pg_catalog.format(
    $sql$select * from private.settle_sourcing_judgement_batch(
      %L::uuid, 0, %L::uuid, %L::uuid,
      '[{"resultId":"%s","band":"hidden","checklistEvidenceJson":{"schemaVersion":7,"closeness":0,"judgement":{"state":"complete"},"requirements":[]},"score":null,"tier":null,"assessments":[]}]'::jsonb,
      '{"expectedCount":5,"validCount":1,"missingCount":4,"invalidCount":0,"reasons":{"response_incomplete":4}}'::jsonb,
      'provider_refused', false, 0, 0, 0)$sql$,
    :'eval_evaluation_job_id', :'batch_ai_run_id', :'batch_claim_token', :'eligible_id'
  ),
  '22023',
  'invalid_sourcing_batch_candidate',
  'a schemaVersion 7 settle row is refused'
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
  'the row the batch never reached stays awaiting_judgement until finalize'
);

-- ---------------------------------------------------------------------------
-- finalize_sourcing_run_evaluation: admits the exhausted row on its
-- provisional band with the "not fully scored" fallback, re-ranks and
-- completes the run -- never sourcing_scoring_incomplete.
-- ---------------------------------------------------------------------------

select outcome, run_id
from private.finalize_sourcing_run_evaluation(:'eval_evaluation_job_id'::uuid)
\gset finalize_

select is(:'finalize_outcome'::text, 'completed', 'finalize always completes a checklist run');

select is(
  (select status::text || ':' || coalesce(failure_code, 'null') from app.sourcing_runs
    where id = :'completed_run_id'::uuid),
  'completed:null',
  'the run settles completed with no failure code, never sourcing_scoring_incomplete'
);

select is(
  (select eligibility from app.sourcing_run_results where id = :'exhausted_id'::uuid),
  'eligible',
  'the never-judged row is admitted on its provisional band by the fallback'
);

select is(
  (
    select (ai_run_id is null)::text || ':' || (checklist_evidence_json -> 'judgement' ->> 'state')
      || ':' || score::text || ':' || tier::text
    from app.candidate_evaluations where sourcing_run_result_id = :'exhausted_id'::uuid
  ),
  'true:unavailable:60.0000:1',
  'the fallback evaluation carries no ai_run_id, judgement.state unavailable, and the row''s own provisional band/score'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'claim_run_id'::uuid and eligibility = 'awaiting_judgement'
  ),
  0,
  'no row remains awaiting_judgement once the run has finalized'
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
  ),
  1,
  'exactly the fallback-admitted row reads notFullyScored'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'final_page_rows_json'::jsonb) row_value(value)
    where row_value.value ->> 'scoringState' is not null
  ),
  0,
  'no row shows a pending scoringState once the run has finalized'
);

-- ---------------------------------------------------------------------------
-- Coverage requires the judged evaluation (or the not-fully-scored form).
-- ---------------------------------------------------------------------------

select eligible_count, scored_count, missing_count, inconsistent_evidence
from private.sourcing_run_evaluation_coverage(:'claim_run_id'::uuid)
\gset cov_

select is(
  :'cov_eligible_count'::text || ':' || :'cov_scored_count'::text || ':'
    || :'cov_missing_count'::text || ':' || :'cov_inconsistent_evidence'::text,
  '2:2:0:f',
  'a judged evaluation and a not-fully-scored evaluation both read complete'
);

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.candidate_evaluations
set checklist_evidence_json = pg_catalog.jsonb_set(checklist_evidence_json, '{judgement,state}', '"none"')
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
set checklist_evidence_json = pg_catalog.jsonb_set(checklist_evidence_json, '{judgement,state}', '"unavailable"')
where sourcing_run_result_id = :'exhausted_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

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

-- A completed checklist run whose rows are complete or not fully scored has
-- nothing to repair.
select outcome
from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000017902', '00000000-0000-4000-8000-000000017901',
  '00000000-0000-4000-8000-000000017904', :'claim_run_id'::uuid,
  :'eval_evaluation_job_id'::uuid, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()
) \gset repair_done_

select is(:'repair_done_outcome'::text, 'already_complete',
  'a completed checklist run with not-fully-scored rows answers already_complete');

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
  1,
  'the carried judged evaluation keeps its ai_run_id'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.criterion_evaluations criterion
    join app.candidate_evaluations cand on cand.id = criterion.candidate_evaluation_id
    join app.sourcing_run_results rr on rr.id = cand.sourcing_run_result_id
    where rr.sourcing_run_id = :'jc_run_id'::uuid
  ),
  2,
  'the carried evaluation keeps its requirement and preference criterion rows'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.sourcing_run_evaluation_coverage(:'jc_run_id'::uuid)
    where missing_count = 0 and scored_count = 2
  ),
  1,
  'the carried judged and not-fully-scored evaluations are complete on the child run'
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

select * from finish();
rollback;
