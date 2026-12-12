-- PRO-589: decision context version 5 for a confirmed agent batch. The view
-- agent_batch is paired with source agent_proposal in both directions, the real
-- approve and reject doors store such a context beside the decision, the audit
-- row of a decision made under a confirming proposal names that proposal, a
-- context for a proposal nobody is confirming is refused before anything is
-- written, the same item key replays after the candidate moved, a new key on a
-- moved candidate is a state conflict, and the turn audit read lists the
-- decisions as made through the proposal. The fixture uses the real request,
-- claim, persist, judgement-settle and finalize doors and the real agent turn,
-- tool call and proposal doors.
begin;

select plan(64);

-- 1. The revision row. The web writes the new view, but no worker does.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261116100900'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the agent batch decision context revision keeps the previous runtime floor');

-- 2. The validator is still closed to every runtime role.
select is((select pg_catalog.count(*)::integer
  from (values ('private.review_decision_context_v5_valid(jsonb)'),
    ('private.review_decision_context_valid(jsonb)')) as f(signature),
    (values ('public'), ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('authenticated'), ('anon'), ('service_role')) as r(role_name)
  where pg_catalog.has_function_privilege(r.role_name, f.signature, 'EXECUTE')),
  0, 'no application role can call the version 5 validator or the dispatcher');

-- 3. The validator and the dispatcher, as the owner.
set local role provena_migrator;
\set kb '{"schemaVersion":5,"view":"agent_batch","conversationId":"00000000-0000-4000-8000-0000000294c1","turnId":"00000000-0000-4000-8000-0000000294c2","toolCallId":"00000000-0000-4000-8000-0000000294c3","cardOrdinal":2,"cardsShown":5,"band":"near_miss","promptVersionId":"00000000-0000-4000-8000-0000000294c4","dwellMs":null,"dialogOpenMs":null,"firstReasonCode":"too_senior","source":"agent_proposal","proposedActionId":"00000000-0000-4000-8000-0000000294c5"}'
\set kp '{"schemaVersion":5,"view":"pack_panel","conversationId":"00000000-0000-4000-8000-0000000294c1","turnId":"00000000-0000-4000-8000-0000000294c2","toolCallId":"00000000-0000-4000-8000-0000000294c3","cardOrdinal":2,"cardsShown":5,"band":"near_miss","promptVersionId":"00000000-0000-4000-8000-0000000294c4","dwellMs":5321,"dialogOpenMs":4210,"firstReasonCode":"strong_trajectory","source":"member","proposedActionId":null}'
select is(private.review_decision_context_valid(:'kb'::jsonb), true, 'a confirmed agent batch context is valid');
select is(private.review_decision_context_valid(:'kp'::jsonb), true, 'a Member''s panel decision is still valid');
select is(private.review_decision_context_valid((:'kb'::jsonb || '{"band":"match","cardOrdinal":5}'::jsonb)), true, 'the match band and the last item of a batch are valid');
select is(private.review_decision_context_valid((:'kb'::jsonb || '{"firstReasonCode":null}'::jsonb)), true, 'a batch with no first reason is valid');
select is(private.review_decision_context_valid((:'kb'::jsonb || '{"view":"pack_panel"}'::jsonb)), false, 'the panel view with a proposal source is refused');
select is(private.review_decision_context_valid((:'kb'::jsonb || '{"source":"member","proposedActionId":null}'::jsonb)), false, 'the agent batch view with a Member source is refused');
select is(private.review_decision_context_valid((:'kb'::jsonb || '{"proposedActionId":null}'::jsonb)), false, 'a proposal source without its proposal is refused');
select is(private.review_decision_context_valid((:'kp'::jsonb || '{"view":"agent_batch"}'::jsonb)), false, 'the agent batch view on a Member decision is refused');
select is(private.review_decision_context_valid((:'kb'::jsonb || '{"view":"agent_bulk"}'::jsonb)), false, 'an unknown view is refused');
select is(private.review_decision_context_valid((:'kb'::jsonb || '{"view":"chat"}'::jsonb)), false, 'the chat view is still refused under version 5');
select is(private.review_decision_context_valid((:'kb'::jsonb - 'toolCallId')), false, 'a batch context without its tool call is refused');
select is(private.review_decision_context_valid((:'kb'::jsonb || '{"cardOrdinal":6}'::jsonb)), false, 'an item past the batch size is refused');
select is(private.review_decision_context_valid((:'kb'::jsonb || '{"extra":1}'::jsonb)), false, 'an extra key is refused');
select is(private.review_decision_context_valid('{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321}'::jsonb), true, 'the dispatcher still admits version 1');
select is(private.review_decision_context_valid('{"schemaVersion":2,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321,"firstReasonCode":"strong_trajectory","dialogOpenMs":4210}'::jsonb), true, 'the dispatcher still admits version 2');
select is(private.review_decision_context_valid('{"schemaVersion":3,"view":"chat","turnId":"00000000-0000-4000-8000-0000000294c2","cardOrdinal":1,"cardsShown":1,"band":"match","promptVersionId":"00000000-0000-4000-8000-0000000294c4","dwellMs":null,"dialogOpenMs":null,"firstReasonCode":null}'::jsonb), true, 'the dispatcher still admits version 3');
select is(private.review_decision_context_valid('{"schemaVersion":4,"view":"chat","turnId":"00000000-0000-4000-8000-0000000294c2","cardOrdinal":1,"cardsShown":1,"band":"match","promptVersionId":"00000000-0000-4000-8000-0000000294c4","dwellMs":null,"dialogOpenMs":null,"firstReasonCode":null,"source":"agent_proposal","proposedActionId":"00000000-0000-4000-8000-0000000294c5"}'::jsonb), true, 'version 4 keeps its own source and proposal pairing');
select is(private.review_decision_context_request_part(:'kb'::jsonb) = private.review_decision_context_request_part((:'kb'::jsonb || '{"dwellMs":1,"dialogOpenMs":2}'::jsonb)), true, 'the request part of a batch context ignores the dwell and the dialog time');
select is(private.review_decision_context_request_part(:'kb'::jsonb) = private.review_decision_context_request_part((:'kb'::jsonb || '{"proposedActionId":"00000000-0000-4000-8000-0000000294c9"}'::jsonb)), false, 'the request part binds the proposal');

-- 3. The fixture: a fully evaluated checklist run of seven candidates.
reset role;
grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000029401'),
  ('00000000-0000-4000-8000-000000029402'),
  ('00000000-0000-4000-8000-000000029403');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401', 'corrections-fixture@example.test', 'Corrections Fixture'),
  ('00000000-0000-4000-8000-000000029412', '00000000-0000-4000-8000-000000029402', 'origin-reader@example.test', 'Origin Reader'),
  ('00000000-0000-4000-8000-000000029413', '00000000-0000-4000-8000-000000029403', 'origin-revoked@example.test', 'Origin Revoked');
update app.members
set status = 'revoked', revoked_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000029413';
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029421', 'Corrections Fixture Co', 'corrections-fixture-co', 'America/New_York', '00000000-0000-4000-8000-000000029411');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029431', '00000000-0000-4000-8000-000000029421', 'Corrections Role', 'active'::app.role_status, 'America/New_York', '00000000-0000-4000-8000-000000029411');
insert into app.role_brains (id, role_id) values ('00000000-0000-4000-8000-000000029441', '00000000-0000-4000-8000-000000029431');
insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029451', '00000000-0000-4000-8000-000000029441', 1, 'human_edit'::app.brain_version_source, 1, 'corrections-fixture-checksum', '{}'::jsonb, '00000000-0000-4000-8000-000000029411');
update app.role_brains set current_version_id = '00000000-0000-4000-8000-000000029451', latest_approved_version_id = '00000000-0000-4000-8000-000000029451'
where id = '00000000-0000-4000-8000-000000029441';
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values ('00000000-0000-4000-8000-000000029461', '00000000-0000-4000-8000-000000029431', '00000000-0000-4000-8000-000000029471', '00000000-0000-4000-8000-000000029471');

insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id)
values ('00000000-0000-4000-8000-000000029471', '00000000-0000-4000-8000-000000029461', 1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000029451',
  ('{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[{"kind":"judgement","text":"Seems ambitious","weight":"medium","signal":null,"values":null,"companyIds":null,"min":null,"max":null}],"requirements":[{"id":"employer-acme","label":"Worked at Acme","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"},{"id":"payments-infra","label":"Worked on payments infrastructure","rule":{"kind":"judgement","text":"has worked on payments infrastructure"},"allowance":{"min":null,"max":null},"origin":"agent"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}')::jsonb,
  'Employer Acme plus payments infra judgement', 'One judgement preference', 'Synthetic PRO-347 fixture.', '00000000-0000-4000-8000-000000029411');


select outcome, run_id, job_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401', '00000000-0000-4000-8000-000000029431', '00000000-0000-4000-8000-000000029471', (select lock_version from app.strategies where id = '00000000-0000-4000-8000-000000029461'), 100, null, 'r-corrections-a', pg_catalog.gen_random_uuid(), 50, 3500
) \gset a_request_
select is((:'a_request_outcome'::text), 'created', 'a run on strategy version 1 is requested');
select claim_token, run_id, page_id from private.claim_sourcing_run_page(:'a_request_job_id'::uuid, 1) \gset a_claim_
select outcome from private.mark_sourcing_run_page_dispatched(:'a_request_job_id'::uuid, :'a_claim_claim_token'::uuid, :'a_claim_page_id'::uuid) \gset a_dispatch_
select outcome, persisted_count from private.persist_sourcing_run_chunk(:'a_request_job_id'::uuid, :'a_claim_claim_token'::uuid, $rows$[{"providerRank":1,"providerPersonId":"a-1","linkedinUrl":null,"firstName":"Pat","lastName":"One","fullName":"Pat One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat One"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":2,"providerPersonId":"a-2","linkedinUrl":null,"firstName":"Pat","lastName":"Two","fullName":"Pat Two","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Two"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":2,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":3,"providerPersonId":"a-3","linkedinUrl":null,"firstName":"Pat","lastName":"Three","fullName":"Pat Three","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Three"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":3,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":4,"providerPersonId":"a-4","linkedinUrl":null,"firstName":"Pat","lastName":"Four","fullName":"Pat Four","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Four"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":4,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":5,"providerPersonId":"a-5","linkedinUrl":null,"firstName":"Pat","lastName":"Five","fullName":"Pat Five","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Five"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":5,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":6,"providerPersonId":"a-6","linkedinUrl":null,"firstName":"Pat","lastName":"Six","fullName":"Pat Six","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Six"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":6,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},{"providerRank":7,"providerPersonId":"a-7","linkedinUrl":null,"firstName":"Pat","lastName":"Seven","fullName":"Pat Seven","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Seven"},"contentChecksum":"a111111111111111111111111111111111111111111111111111111111111111","matchRank":7,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}}]$rows$::jsonb) \gset a_chunk_
select outcome from private.settle_sourcing_run_page(:'a_request_job_id'::uuid, :'a_claim_claim_token'::uuid, :'a_claim_page_id'::uuid, 'persisted', 100, 1500, 'cursor-1', 'more_available', 500, null,
  '[{"id":"employer-acme","passedCount":7},{"id":"payments-infra","passedCount":0}]'::jsonb) \gset a_settle_page_
select outcome, stop_reason, claim_token from private.claim_sourcing_run_page(:'a_request_job_id'::uuid, 2) \gset a_stop_
select outcome, run_id from private.complete_sourcing_run(:'a_request_job_id'::uuid, :'a_stop_claim_token'::uuid, 0, 0, null, :'a_stop_stop_reason'::text) \gset a_completed_
select id as evaluation_job_id from app.job_runs where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'a_completed_run_id'::uuid \gset a_eval_
select outcome from private.begin_sourcing_run_evaluation(:'a_eval_evaluation_job_id'::uuid) \gset a_begin_
select outcome, ai_run_id, claim_token, criteria_json from private.begin_sourcing_judgement_batch(:'a_eval_evaluation_job_id'::uuid, 0) \gset a_batch_
select criterion.value ->> 'strategyCriterionId' as requirement_id from pg_catalog.jsonb_array_elements(:'a_batch_criteria_json'::jsonb) criterion(value) where criterion.value ->> 'role' = 'requirement' \gset a_crit_
select criterion.value ->> 'strategyCriterionId' as preference_id from pg_catalog.jsonb_array_elements(:'a_batch_criteria_json'::jsonb) criterion(value) where criterion.value ->> 'role' = 'preference' \gset a_crit_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 1 \gset a1_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 2 \gset a2_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 3 \gset a3_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 4 \gset a4_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 5 \gset a5_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 6 \gset a6_
select id as id, candidacy_id as cand, profile_snapshot_id as snap from app.sourcing_run_results where sourcing_run_id = :'a_completed_run_id'::uuid and provider_rank = 7 \gset a7_


select outcome, scored_count from private.settle_sourcing_judgement_batch(
  :'a_eval_evaluation_job_id'::uuid, 0, :'a_batch_ai_run_id'::uuid, :'a_batch_claim_token'::uuid,
  ('[' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a1_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"unknown","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a2_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a3_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a4_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a5_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a6_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ',' || pg_catalog.format('{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]},"score":85,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement judged."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Ambition judged."}]}', :'a7_id', :'a_crit_requirement_id', :'a_crit_preference_id') || ']')::jsonb,
  '{"expectedCount":7,"validCount":7,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 900, 400, 0) \gset a_settle_
select outcome from private.finalize_sourcing_run_evaluation(:'a_eval_evaluation_job_id'::uuid) \gset a_finalize_

select is((:'a_settle_outcome'::text || ':' || :'a_settle_scored_count'::integer), 'settled:7', 'the judge verdicts for run A settle, one admitted row each');
select is((:'a_finalize_outcome'::text), 'completed', 'run A completes');
select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a1_id'::uuid \gset a1_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a2_id'::uuid \gset a2_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a3_id'::uuid \gset a3_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a4_id'::uuid \gset a4_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a5_id'::uuid \gset a5_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a6_id'::uuid \gset a6_

select rr.candidacy_id as cand, rr.profile_snapshot_id as snap, ca.lock_version as lock, rr.review_disposition as disp from app.sourcing_run_results rr join app.candidacies ca on ca.id = rr.candidacy_id where rr.id = :'a7_id'::uuid \gset a7_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a1_id'::uuid \gset a1_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a2_id'::uuid \gset a2_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a3_id'::uuid \gset a3_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a4_id'::uuid \gset a4_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a5_id'::uuid \gset a5_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a6_id'::uuid \gset a6_ce_

select max(e.id::text) filter (where sc.criterion_key like 'requirement|%') as req, max(e.id::text) filter (where sc.criterion_key like 'judgement|%') as pref
  from app.candidate_evaluations ev join app.criterion_evaluations e on e.candidate_evaluation_id = ev.id
  join app.strategy_criteria sc on sc.id = e.strategy_criterion_id
  where ev.sourcing_run_result_id = :'a7_id'::uuid \gset a7_ce_
-- 4. A turn, a tool call and two proposals of the Member, as the agent made them.
set local role provena_migrator;
insert into app.ai_prompt_versions (
  id, capability, version_number, provider, model_default, prompt_template,
  output_schema_json, schema_hash
) values (
  '00000000-0000-4000-8000-000000294441', 'agent_chat_turn', 294, 'pgtap-provider',
  'pgtap-model', 'pgTAP batch prompt', '{"type":"object"}'::jsonb, 'sha256:pgtap-batch');
update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'agent_chat_turn' and activated_at is not null and retired_at is null;

update app.ai_prompt_versions
set activated_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000294441';

set local role provena_web;
select outcome, conversation_id, turn_id, runner_token from private.request_agent_turn(
  '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401', null,
  'Reject the near misses from big banks', null, null, pg_catalog.gen_random_uuid(), null,
  pg_catalog.gen_random_uuid()) \gset t_
select is(:'t_outcome'::text, 'started', 'the Member starts a chat turn');

\set call1 '00000000-0000-4000-8000-000000294451'
\set call2 '00000000-0000-4000-8000-000000294452'
select is((select outcome from private.begin_agent_tool_call(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    :'t_turn_id'::uuid, :'t_runner_token'::uuid, :'call1'::uuid, 'call-1',
    'sourcing_propose_decisions', 1, 'candidate_decision', 'none', '{"roleId": "x"}')),
  'begun', 'the first decision proposal begins as a candidate decision tool call');
select is((select outcome from private.begin_agent_tool_call(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    :'t_turn_id'::uuid, :'t_runner_token'::uuid, :'call2'::uuid, 'call-2',
    'sourcing_propose_decisions', 1, 'candidate_decision', 'none', '{"roleId": "x"}')),
  'begun', 'the second decision proposal begins too');

select outcome, proposal_id, proposal_sha256 from private.create_agent_proposed_action(
  '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
  :'t_turn_id'::uuid, :'t_runner_token'::uuid, :'call1'::uuid, 'candidate_decision',
  pg_catalog.jsonb_build_object('roleId', '00000000-0000-4000-8000-000000029431',
    'items', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('key', '00000000-0000-4000-8000-0000002945a1'),
      pg_catalog.jsonb_build_object('key', '00000000-0000-4000-8000-0000002945a2'),
      pg_catalog.jsonb_build_object('key', '00000000-0000-4000-8000-0000002945a3'))),
  '{"title": "Reject near misses"}', '[]') \gset p1_
select is(:'p1_outcome'::text, 'created', 'a candidate decision proposal is created with item keys');
select outcome, proposal_id, proposal_sha256 from private.create_agent_proposed_action(
  '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
  :'t_turn_id'::uuid, :'t_runner_token'::uuid, :'call2'::uuid, 'candidate_decision',
  pg_catalog.jsonb_build_object('roleId', '00000000-0000-4000-8000-000000029431',
    'items', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('key', '00000000-0000-4000-8000-0000002945b1'))),
  '{"title": "Another batch"}', '[]') \gset p2_
select is(:'p2_outcome'::text, 'created', 'a second proposal nobody confirms is created');
select is((select outcome from private.settle_agent_tool_call(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    :'t_turn_id'::uuid, :'t_runner_token'::uuid, :'call1'::uuid, 'proposed', null,
    'candidate_decision_proposal',
    pg_catalog.jsonb_build_object('status', 'proposed', 'proposalId', :'p1_proposal_id'::uuid, 'data', '{}'::jsonb),
    pg_catalog.jsonb_build_object('proposalId', :'p1_proposal_id'::uuid, 'status', 'proposed'), null)),
  'settled', 'the first tool call settles as proposed');
select is((select outcome from private.settle_agent_tool_call(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    :'t_turn_id'::uuid, :'t_runner_token'::uuid, :'call2'::uuid, 'proposed', null,
    'candidate_decision_proposal',
    pg_catalog.jsonb_build_object('status', 'proposed', 'proposalId', :'p2_proposal_id'::uuid, 'data', '{}'::jsonb),
    pg_catalog.jsonb_build_object('proposalId', :'p2_proposal_id'::uuid, 'status', 'proposed'), null)),
  'settled', 'the second tool call settles as proposed');

-- The Member confirms the first proposal and leaves the second alone.
\set k1 '00000000-0000-4000-8000-0000002945c1'
select is((select outcome from private.begin_agent_proposed_action(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    :'p1_proposal_id'::uuid, :'p1_proposal_sha256', '{}', :'k1'::uuid)),
  'begun', 'the Member begins confirming the first proposal');

select is((select pg_catalog.jsonb_build_array(
    origin.origin_json ->> 'conversationId', origin.origin_json ->> 'turnId',
    origin.origin_json ->> 'toolCallId',
    (select pg_catalog.count(*)::integer from pg_catalog.jsonb_object_keys(origin.origin_json)))
  from private.load_agent_proposed_action_origin(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    :'p1_proposal_id'::uuid) as origin),
  pg_catalog.jsonb_build_array(:'t_conversation_id'::text, :'t_turn_id'::text, :'call1'::text, 3),
  'the origin door gives the owner the conversation, turn and tool call of the first proposal row and nothing else');
select is((select pg_catalog.jsonb_build_array(
    origin.origin_json ->> 'turnId', origin.origin_json ->> 'toolCallId')
  from private.load_agent_proposed_action_origin(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    :'p2_proposal_id'::uuid) as origin),
  pg_catalog.jsonb_build_array(:'t_turn_id'::text, :'call2'::text),
  'the second proposal row names its own tool call under the same turn');
select is((select pg_catalog.jsonb_build_array(
    loaded.proposal_json ?| array['turnId', 'toolCallId', 'payload', 'payloadJson', 'display', 'displayJson'])
  from private.load_agent_proposed_action(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    :'p1_proposal_id'::uuid) as loaded),
  pg_catalog.jsonb_build_array(false),
  'the card load door still returns neither the turn, the tool call, the payload nor the display');
select is((select pg_catalog.array_agg(origin.outcome order by origin.outcome)
  from (
    select outcome from private.load_agent_proposed_action_origin(
      '00000000-0000-4000-8000-000000029412', '00000000-0000-4000-8000-000000029402',
      :'p1_proposal_id'::uuid)
    union all
    select outcome from private.load_agent_proposed_action_origin(
      '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029402',
      :'p1_proposal_id'::uuid)
    union all
    select outcome from private.load_agent_proposed_action_origin(
      '00000000-0000-4000-8000-000000029413', '00000000-0000-4000-8000-000000029403',
      :'p1_proposal_id'::uuid)
    union all
    select outcome from private.load_agent_proposed_action_origin(
      '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
      pg_catalog.gen_random_uuid())
    union all
    select outcome from private.load_agent_proposed_action_origin(
      '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401', null)) as origin),
  array['actor_forbidden', 'actor_forbidden', 'invalid_request', 'not_found', 'not_found'],
  'the origin door refuses a non-owner, a mismatched session, a revoked Member, an unknown proposal and a null one');
set local role provena_migrator;
update app.agent_conversations set visibility = 'link' where id = :'t_conversation_id'::uuid;
set local role provena_web;
select is((select pg_catalog.jsonb_build_array(origin.outcome, origin.origin_json)
  from private.load_agent_proposed_action_origin(
    '00000000-0000-4000-8000-000000029412', '00000000-0000-4000-8000-000000029402',
    :'p1_proposal_id'::uuid) as origin),
  pg_catalog.jsonb_build_array('not_found', null),
  'a reader of a link chat still gets no origin');
set local role provena_migrator;
update app.agent_conversations set visibility = 'private' where id = :'t_conversation_id'::uuid;
set local role provena_web;
select is((select pg_catalog.jsonb_build_object(
    'web', pg_catalog.has_function_privilege('provena_web',
      'private.load_agent_proposed_action_origin(uuid,uuid,uuid)', 'EXECUTE'),
    'others', (select pg_catalog.count(*)::integer
      from (values ('public'), ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
        ('authenticated'), ('anon'), ('service_role'), ('authenticator'), ('supabase_auth_admin')) as r(role_name)
      where pg_catalog.has_function_privilege(r.role_name,
        'private.load_agent_proposed_action_origin(uuid,uuid,uuid)', 'EXECUTE')))),
  '{"web": true, "others": 0}'::jsonb,
  'only the web role can call the origin door');

\set cb1 '{"schemaVersion":5,"view":"agent_batch","conversationId":"__CONV__","turnId":"__TURN__","toolCallId":"__CALL1__","cardOrdinal":1,"cardsShown":3,"band":"near_miss","promptVersionId":"00000000-0000-4000-8000-000000029471","dwellMs":null,"dialogOpenMs":null,"firstReasonCode":"too_senior","source":"agent_proposal","proposedActionId":"__PROP1__"}'
select pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(:'cb1',
  '__CONV__', :'t_conversation_id'), '__TURN__', :'t_turn_id'), '__CALL1__', :'call1'), '__PROP1__', :'p1_proposal_id') as ctx \gset cb1_
select pg_catalog.jsonb_build_object('v', 1, 'kind', 'proposal', 'proposedActionId', :'p1_proposal_id'::uuid,
  'confirmKey', :'k1'::uuid)::text as ctx \gset pc1_
select pg_catalog.jsonb_build_object('v', 1, 'kind', 'proposal', 'proposedActionId', :'p2_proposal_id'::uuid,
  'confirmKey', :'k1'::uuid)::text as ctx \gset pc2_
select pg_catalog.jsonb_build_object('v', 1, 'kind', 'proposal', 'proposedActionId', :'p1_proposal_id'::uuid,
  'confirmKey', '00000000-0000-4000-8000-0000002945c2'::uuid)::text as ctx \gset pc3_

-- 5. The reject door under the confirming proposal's context.
select pg_catalog.set_config('provena.agent_context', :'pc1_ctx', true);
select outcome, receipt_json from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
  '00000000-0000-4000-8000-000000029431', :'a_completed_run_id'::uuid, :'a1_id'::uuid,
  :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000029471', :'a1_lock'::bigint,
  'pending', '00000000-0000-4000-8000-0000002945a1', pg_catalog.gen_random_uuid(),
  'standard', 'too_senior', 1, null, null, null, :'cb1_ctx'::jsonb, null) \gset rj_
select is(:'rj_outcome'::text, 'rejected', 'Reject stores an agent batch decision under the confirming proposal');
select pg_catalog.set_config('provena.agent_context', '', true);

set local role provena_migrator;
select is((select decision_context_json from app.review_actions where sourcing_run_result_id = :'a1_id'::uuid and action = 'reject'), :'cb1_ctx'::jsonb, 'the review action carries the agent batch context exactly as sent');
select is((select decision_context_json ->> 'view' from app.review_actions where sourcing_run_result_id = :'a1_id'::uuid and action = 'reject'), 'agent_batch', 'the stored view tells a confirmed batch from a panel click');
select is((select pg_catalog.jsonb_build_array(audit.agent_proposed_action_id = :'p1_proposal_id'::uuid, audit.agent_turn_id, audit.agent_tool_call_id, audit.actor_kind::text, audit.member_id)
  from app.audit_events as audit where audit.action = 'candidate_review.rejected' and audit.resource_id = :'a1_id'::uuid),
  pg_catalog.jsonb_build_array(true, null, null, 'member', '00000000-0000-4000-8000-000000029411'::uuid),
  'the rejection''s audit row names the proposal, with no turn or call, and its actor is the confirming Member');

-- 6. The approve door under the same proposal.
set local role provena_web;
select pg_catalog.set_config('provena.agent_context', :'pc1_ctx', true);
select outcome, receipt_json from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
  '00000000-0000-4000-8000-000000029431', :'a_completed_run_id'::uuid, :'a2_id'::uuid,
  :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000029471', :'a2_lock'::bigint,
  'pending', '00000000-0000-4000-8000-0000002945a2', pg_catalog.gen_random_uuid(),
  (:'cb1_ctx'::jsonb || '{"cardOrdinal":2,"band":"match","firstReasonCode":"strong_trajectory"}'::jsonb),
  array['strong_trajectory'], 2, null, null::jsonb) \gset ap_
select is(:'ap_outcome'::text, 'approved', 'Approve stores an agent batch decision under the same proposal');
select pg_catalog.set_config('provena.agent_context', '', true);

-- 7. The same item key replays after the candidate moved; a new key conflicts.
select pg_catalog.set_config('provena.agent_context', :'pc1_ctx', true);
select is((select outcome from private.reject_reviewed_candidate(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    '00000000-0000-4000-8000-000000029431', :'a_completed_run_id'::uuid, :'a1_id'::uuid,
    :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000029471', :'a1_lock'::bigint,
    'pending', '00000000-0000-4000-8000-0000002945a1', pg_catalog.gen_random_uuid(),
    'standard', 'too_senior', 1, null, null, null, :'cb1_ctx'::jsonb, null)),
  'replayed', 'the same item key and context replay after the candidate was decided');
select is((select outcome from private.reject_reviewed_candidate(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    '00000000-0000-4000-8000-000000029431', :'a_completed_run_id'::uuid, :'a1_id'::uuid,
    :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000029471', :'a1_lock'::bigint,
    'pending', '00000000-0000-4000-8000-0000002945a9', pg_catalog.gen_random_uuid(),
    'standard', 'too_senior', 1, null, null, null, :'cb1_ctx'::jsonb, null)),
  'state_conflict', 'a new key on a candidate that moved is a state conflict');
select pg_catalog.set_config('provena.agent_context', '', true);

-- 8. A context the proposal does not back is refused before anything is written.
select pg_catalog.set_config('provena.agent_context', :'pc2_ctx', true);
select throws_ok(pg_catalog.format($sql$select outcome from private.reject_reviewed_candidate(
    %L, %L, %L, %L, %L, %L, %L, %L, %s::bigint, 'pending', %L, pg_catalog.gen_random_uuid(),
    'standard', 'too_senior', 1, null, null, null, %L::jsonb, null)$sql$,
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    '00000000-0000-4000-8000-000000029431', :'a_completed_run_id', :'a3_id', :'a3_cand', :'a3_snap',
    '00000000-0000-4000-8000-000000029471', :'a3_lock', '00000000-0000-4000-8000-0000002945a3', :'cb1_ctx'),
  '42501', 'agent_context_rejected', 'a proposal nobody is confirming cannot stamp a decision');
select pg_catalog.set_config('provena.agent_context', :'pc3_ctx', true);
select throws_ok(pg_catalog.format($sql$select outcome from private.reject_reviewed_candidate(
    %L, %L, %L, %L, %L, %L, %L, %L, %s::bigint, 'pending', %L, pg_catalog.gen_random_uuid(),
    'standard', 'too_senior', 1, null, null, null, %L::jsonb, null)$sql$,
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    '00000000-0000-4000-8000-000000029431', :'a_completed_run_id', :'a3_id', :'a3_cand', :'a3_snap',
    '00000000-0000-4000-8000-000000029471', :'a3_lock', '00000000-0000-4000-8000-0000002945a3', :'cb1_ctx'),
  '42501', 'agent_context_rejected', 'another confirm key cannot stamp a decision either');
select pg_catalog.set_config('provena.agent_context', '', true);

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a3_id'::uuid), 0, 'a refused context leaves no review action');
select is((select review_disposition from app.sourcing_run_results where id = :'a3_id'::uuid), 'pending', 'a refused context leaves the candidate pending');
select is((select pg_catalog.count(*)::integer from app.idempotency_records where scope like 'candidate-review-%' and idempotency_key = '00000000-0000-4000-8000-0000002945a3'), 0, 'a refused context leaves no idempotency record');

-- 9. Every decision of the batch is on the audit trail, through the proposal.
select is((select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.action in ('candidate_review.approved', 'candidate_review.rejected')
    and audit.agent_proposed_action_id = :'p1_proposal_id'::uuid), 2,
  'both decisions of the batch carry the proposal on their audit rows');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.action in ('candidate_review.approved', 'candidate_review.rejected')
    and audit.agent_proposed_action_id is distinct from :'p1_proposal_id'::uuid
    and audit.resource_id in (:'a1_id'::uuid, :'a2_id'::uuid, :'a3_id'::uuid)), 0,
  'no other decision row of the batch lacks the proposal');
set local role provena_web;
select is((select pg_catalog.count(*)::integer
  from private.load_agent_turn_audit('00000000-0000-4000-8000-000000029411',
    '00000000-0000-4000-8000-000000029401', :'t_turn_id'::uuid) as audit,
    pg_catalog.jsonb_array_elements(audit.actions_json) as entry(value)
  where entry.value ->> 'via' = 'proposal'
    and entry.value ->> 'action' in ('candidate_review.approved', 'candidate_review.rejected')
    and entry.value ->> 'proposedActionId' = :'p1_proposal_id'),
  2, 'the turn audit lists both decisions as made through the proposal');

-- 10. A find-more continuation that is only queued does not supersede its parent:
-- the parent's people can still be decided through a confirmed batch, and the
-- queued child holds no row for the decision made after it was requested.
set local role provena_migrator;
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
  idempotency_key, input_json, correlation_id
) values (
  '00000000-0000-4000-8000-0000002946d1', 'execute-sourcing-scan-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002946d2', 'pending'::app.work_status, 1,
  'pgtap-agent-batch-find-more-child', '{}'::jsonb, pg_catalog.gen_random_uuid());
insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, parent_run_id, lineage_kind, lineage_root_run_id,
  page_size, requested_match_count)
select '00000000-0000-4000-8000-0000002946d2', parent.role_id, parent.strategy_id,
  parent.run_number + 1, parent.source, parent.strategy_version_id,
  parent.role_brain_version_id, parent.requested_batch_size, 'queued'::app.run_status,
  parent.requested_by_member_id, '00000000-0000-4000-8000-0000002946d1',
  pg_catalog.gen_random_uuid(), parent.id, 'continuation', parent.id, 100, 50
from app.sourcing_runs as parent
where parent.id = :'a_completed_run_id'::uuid;

set local role provena_web;
select is((select run_json ->> 'runSuperseded'
  from private.load_sourcing_run_review_facets(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    '00000000-0000-4000-8000-000000029431', :'a_completed_run_id'::uuid,
    array[:'a4_id'::uuid], false, false) as facets
  where facets.run_json is not null),
  'false', 'a parent whose find-more child is only queued is not superseded');
select pg_catalog.set_config('provena.agent_context', :'pc1_ctx', true);
select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
  '00000000-0000-4000-8000-000000029431', :'a_completed_run_id'::uuid, :'a4_id'::uuid,
  :'a4_cand'::uuid, :'a4_snap'::uuid, '00000000-0000-4000-8000-000000029471', :'a4_lock'::bigint,
  'pending', '00000000-0000-4000-8000-0000002945a4', pg_catalog.gen_random_uuid(),
  'standard', 'too_senior', 1, null, null, null,
  (:'cb1_ctx'::jsonb || '{"cardOrdinal":2}'::jsonb), null) \gset late_
select is(:'late_outcome'::text, 'rejected',
  'a confirmed batch can still decide a person of the parent while its child is queued');
select pg_catalog.set_config('provena.agent_context', '', true);
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_array(rr.review_disposition,
    (select pg_catalog.count(*)::integer from app.review_actions as action
      where action.sourcing_run_result_id = rr.id and action.action = 'reject'
        and action.decision_context_json ->> 'view' = 'agent_batch'))
  from app.sourcing_run_results as rr where rr.id = :'a4_id'::uuid),
  pg_catalog.jsonb_build_array('rejected', 1),
  'the late decision on the parent is stored as an agent batch decision');
select is((select pg_catalog.count(*)::integer from app.sourcing_run_results
  where sourcing_run_id = '00000000-0000-4000-8000-0000002946d2'),
  0, 'the queued child holds no row for a decision made on the parent after it was requested');

-- 11. Once the child completed, its parent is superseded: the facets say so and
-- the door refuses a person of the parent without writing anything.
update app.job_runs
set status = 'succeeded'::app.work_status, completed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-0000002946d1';
update app.sourcing_runs
set status = 'completed'::app.run_status, completed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-0000002946d2';
set local role provena_web;
select is((select run_json ->> 'runSuperseded'
  from private.load_sourcing_run_review_facets(
    '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
    '00000000-0000-4000-8000-000000029431', :'a_completed_run_id'::uuid,
    array[:'a5_id'::uuid], false, false) as facets
  where facets.run_json is not null),
  'true', 'a parent whose find-more child completed is superseded');
select pg_catalog.set_config('provena.agent_context', :'pc1_ctx', true);
select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
  '00000000-0000-4000-8000-000000029431', :'a_completed_run_id'::uuid, :'a5_id'::uuid,
  :'a5_cand'::uuid, :'a5_snap'::uuid, '00000000-0000-4000-8000-000000029471', :'a5_lock'::bigint,
  'pending', '00000000-0000-4000-8000-0000002945a5', pg_catalog.gen_random_uuid(),
  'standard', 'too_senior', 1, null, null, null,
  (:'cb1_ctx'::jsonb || '{"cardOrdinal":3}'::jsonb), null) \gset superseded_
select is(:'superseded_outcome'::text, 'run_superseded',
  'a confirmed batch cannot decide a person of a parent whose child completed');
select pg_catalog.set_config('provena.agent_context', '', true);
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_array(rr.review_disposition,
    (select pg_catalog.count(*)::integer from app.review_actions as action
      where action.sourcing_run_result_id = rr.id))
  from app.sourcing_run_results as rr where rr.id = :'a5_id'::uuid),
  pg_catalog.jsonb_build_array('pending', 0),
  'the refused person of the superseded parent stays pending with no review action');
select is((select pg_catalog.count(*)::integer from app.idempotency_records
  where scope like 'candidate-review-%'
    and idempotency_key = '00000000-0000-4000-8000-0000002945a5'),
  0, 'the refusal leaves no idempotency record');

-- 12. PRO-588's feedback door counts the confirmed batch's decisions apart from
-- one-by-one ones: two rejections and one approval, all through the proposal.
update app.agent_conversations
set company_id = '00000000-0000-4000-8000-000000029421',
  role_id = '00000000-0000-4000-8000-000000029431'
where id = :'t_conversation_id'::uuid;
update app.strategies
set agent_conversation_id = :'t_conversation_id'::uuid
where id = '00000000-0000-4000-8000-000000029461';
set local role provena_web;
select outcome, feedback_json from private.load_agent_sourcing_feedback(
  '00000000-0000-4000-8000-000000029411', '00000000-0000-4000-8000-000000029401',
  :'t_conversation_id'::uuid, '00000000-0000-4000-8000-000000029431',
  :'a_completed_run_id'::uuid) \gset fb_
select is(:'fb_outcome'::text, 'loaded', 'the feedback door reads the chat''s search with a confirmed batch on it');
select is(:'fb_feedback_json'::jsonb -> 'decided',
  '{"approved": {"agentBatch": 1, "oneByOne": 0}, "rejected": {"agentBatch": 2, "oneByOne": 0}}'::jsonb,
  'a confirmed batch''s decisions count as agentBatch and none as oneByOne');
select is(:'fb_feedback_json'::jsonb -> 'standardReasons',
  '[{"code": "too_senior", "counts": {"agentBatch": 2, "oneByOne": 0}}]'::jsonb,
  'the batch''s standard reason counts as agentBatch too');

select * from finish();
rollback;
