-- PRO-587: decision context version 5, the closed shape of a decision made in the
-- chat's pack side panel, and the doors that store it. The validator and the
-- dispatcher are checked on their own, then the real approve and reject doors
-- store a version 5 context beside the decision and its per-requirement
-- corrections, replay it, and refuse a malformed one before anything is written.
-- The fixture uses the real request, claim, persist, judgement-settle and
-- finalize doors.
begin;

select plan(73);

-- 1. The revision row. Nothing deployed writes version 5, so the floor holds.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261114100600'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the pack review revision keeps the previous runtime floor');

-- 2. The validator exists and nothing can call it.
select has_function('private', 'review_decision_context_v5_valid', array['jsonb'],
  'review_decision_context_v5_valid exists');
select is((select pg_catalog.count(*)::integer
  from (values ('private.review_decision_context_v5_valid(jsonb)'),
    ('private.review_decision_context_valid(jsonb)')) as f(signature),
    (values ('public'), ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('authenticated'), ('anon'), ('service_role')) as r(role_name)
  where pg_catalog.has_function_privilege(r.role_name, f.signature, 'EXECUTE')),
  0, 'no application role can call the version 5 validator or the dispatcher');

-- 3. The validator and the dispatcher, as the owner.
set local role provena_migrator;
\set k5 '{"schemaVersion":5,"view":"pack_panel","conversationId":"00000000-0000-4000-8000-0000000290c1","turnId":"00000000-0000-4000-8000-0000000290c2","toolCallId":"00000000-0000-4000-8000-0000000290c3","cardOrdinal":2,"cardsShown":5,"band":"match","promptVersionId":"00000000-0000-4000-8000-0000000290c4","dwellMs":5321,"dialogOpenMs":4210,"firstReasonCode":"strong_trajectory","source":"member","proposedActionId":null}'
select is(private.review_decision_context_valid(:'k5'::jsonb), true, 'a full version 5 context is valid');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"view":"agent_batch","source":"agent_proposal","proposedActionId":"00000000-0000-4000-8000-0000000290c5"}'::jsonb)), true, 'a version 5 context of a confirmed agent batch is valid');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"source":"agent_proposal","proposedActionId":"00000000-0000-4000-8000-0000000290c5"}'::jsonb)), false, 'a panel view with a proposal source is refused: the pairing PRO-589 added');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"dwellMs":null,"dialogOpenMs":null,"firstReasonCode":null}'::jsonb)), true, 'a context with no dwell, dialog time or first reason is valid');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"band":"near_miss"}'::jsonb)), true, 'the near-miss band is valid');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"cardOrdinal":5}'::jsonb)), true, 'the last card of the list is valid');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"dwellMs":86400000,"dialogOpenMs":86400000}'::jsonb)), true, 'the longest dwell and dialog time are valid');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"view":"chat"}'::jsonb)), false, 'the chat view is refused under version 5');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"view":"table"}'::jsonb)), false, 'the table view is refused under version 5');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"view":"cards"}'::jsonb)), false, 'the cards view is refused under version 5');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"view":"focus"}'::jsonb)), false, 'the focus view is refused under version 5');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"schemaVersion":4,"view":"chat"}'::jsonb)), false, 'version 4 refuses the conversation and the tool call');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"schemaVersion":6}'::jsonb)), false, 'a later schema version is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"schemaVersion":"5"}'::jsonb)), false, 'a string schema version is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb - 'conversationId')), false, 'a missing conversation is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb - 'toolCallId')), false, 'a missing tool call is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb - 'proposedActionId')), false, 'a missing proposal key is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"sort":"match_rank"}'::jsonb)), false, 'an extra key is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"conversationId":"chat"}'::jsonb)), false, 'a conversation that is not a uuid is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"toolCallId":"call"}'::jsonb)), false, 'a tool call that is not a uuid is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"toolCallId":null}'::jsonb)), false, 'a null tool call is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"turnId":"turn"}'::jsonb)), false, 'a turn that is not a uuid is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"promptVersionId":"p"}'::jsonb)), false, 'a prompt version that is not a uuid is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"cardOrdinal":6}'::jsonb)), false, 'a card past the cards shown is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"cardOrdinal":0}'::jsonb)), false, 'a card ordinal of zero is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"cardsShown":0,"cardOrdinal":0}'::jsonb)), false, 'no cards shown is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"cardOrdinal":1.5}'::jsonb)), false, 'a fractional card ordinal is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"band":"all"}'::jsonb)), false, 'the all band is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"band":"hidden"}'::jsonb)), false, 'a band outside the vocabulary is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"dwellMs":86400001}'::jsonb)), false, 'a dwell beyond one day is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"dwellMs":1.5}'::jsonb)), false, 'a fractional dwell is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"dialogOpenMs":86400001}'::jsonb)), false, 'a dialog time beyond one day is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"dialogOpenMs":"5"}'::jsonb)), false, 'a dialog time that is not a number is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"firstReasonCode":"Not Valid"}'::jsonb)), false, 'a first reason outside the shape is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"source":"agent"}'::jsonb)), false, 'an unknown source is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"source":"agent_proposal"}'::jsonb)), false, 'a proposal decision without its proposal is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"proposedActionId":"00000000-0000-4000-8000-0000000290c5"}'::jsonb)), false, 'a Member decision that names a proposal is refused');
select is(private.review_decision_context_valid((:'k5'::jsonb || '{"source":"agent_proposal","proposedActionId":"proposal"}'::jsonb)), false, 'a proposal that is not a uuid is refused');
select is(private.review_decision_context_valid('{}'::jsonb), false, 'an empty object is refused');
select is(private.review_decision_context_valid('{"schemaVersion":5}'::jsonb), false, 'only a schema version is refused');
select is(private.review_decision_context_valid(null), false, 'a SQL null is not a valid context');
select is(private.review_decision_context_valid('[]'::jsonb), false, 'an array is not a valid context');
select is(private.review_decision_context_valid('{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321}'::jsonb), true, 'the dispatcher still admits version 1');
select is(private.review_decision_context_valid('{"schemaVersion":2,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"table","page":2,"pageSize":25,"ordinalOnPage":1,"dwellMs":5321,"firstReasonCode":"strong_trajectory","dialogOpenMs":4210}'::jsonb), true, 'the dispatcher still admits version 2');
select is(private.review_decision_context_valid('{"schemaVersion":3,"view":"chat","turnId":"00000000-0000-4000-8000-0000000290c2","cardOrdinal":1,"cardsShown":1,"band":"match","promptVersionId":"00000000-0000-4000-8000-0000000290c4","dwellMs":null,"dialogOpenMs":null,"firstReasonCode":null}'::jsonb), true, 'the dispatcher still admits version 3');
select is(private.review_decision_context_valid('{"schemaVersion":4,"view":"chat","turnId":"00000000-0000-4000-8000-0000000290c2","cardOrdinal":1,"cardsShown":1,"band":"match","promptVersionId":"00000000-0000-4000-8000-0000000290c4","dwellMs":null,"dialogOpenMs":null,"firstReasonCode":null,"source":"member","proposedActionId":null}'::jsonb), true, 'the dispatcher still admits version 4');
select is(private.review_decision_context_request_part(:'k5'::jsonb) = private.review_decision_context_request_part((:'k5'::jsonb || '{"dwellMs":1,"dialogOpenMs":2}'::jsonb)), true, 'the request part ignores the dwell and the dialog time of version 5');
select is(private.review_decision_context_request_part(:'k5'::jsonb) = private.review_decision_context_request_part((:'k5'::jsonb || '{"toolCallId":"00000000-0000-4000-8000-0000000290c9"}'::jsonb)), false, 'the request part binds the tool call');

-- 4. The fixture: a fully evaluated checklist run of seven candidates.
reset role;
grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000029001');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', 'corrections-fixture@example.test', 'Corrections Fixture');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029021', 'Corrections Fixture Co', 'corrections-fixture-co', 'America/New_York', '00000000-0000-4000-8000-000000029011');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029031', '00000000-0000-4000-8000-000000029021', 'Corrections Role', 'active'::app.role_status, 'America/New_York', '00000000-0000-4000-8000-000000029011');
insert into app.role_brains (id, role_id) values ('00000000-0000-4000-8000-000000029041', '00000000-0000-4000-8000-000000029031');
insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029051', '00000000-0000-4000-8000-000000029041', 1, 'human_edit'::app.brain_version_source, 1, 'corrections-fixture-checksum', '{}'::jsonb, '00000000-0000-4000-8000-000000029011');
update app.role_brains set current_version_id = '00000000-0000-4000-8000-000000029051', latest_approved_version_id = '00000000-0000-4000-8000-000000029051'
where id = '00000000-0000-4000-8000-000000029041';
insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values ('00000000-0000-4000-8000-000000029061', '00000000-0000-4000-8000-000000029031', '00000000-0000-4000-8000-000000029071', '00000000-0000-4000-8000-000000029071');

insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id)
values ('00000000-0000-4000-8000-000000029071', '00000000-0000-4000-8000-000000029061', 1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000029051',
  ('{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[{"kind":"judgement","text":"Seems ambitious","weight":"medium","signal":null,"values":null,"companyIds":null,"min":null,"max":null}],"requirements":[{"id":"employer-acme","label":"Worked at Acme","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"},{"id":"payments-infra","label":"Worked on payments infrastructure","rule":{"kind":"judgement","text":"has worked on payments infrastructure"},"allowance":{"min":null,"max":null},"origin":"agent"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}')::jsonb,
  'Employer Acme plus payments infra judgement', 'One judgement preference', 'Synthetic PRO-347 fixture.', '00000000-0000-4000-8000-000000029011');


select outcome, run_id, job_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', '00000000-0000-4000-8000-000000029071', (select lock_version from app.strategies where id = '00000000-0000-4000-8000-000000029061'), 100, null, 'r-corrections-a', pg_catalog.gen_random_uuid(), 50, 3500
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
-- 5. The doors store a version 5 context, as the web runtime.
\set k5a '{"schemaVersion":5,"view":"pack_panel","conversationId":"00000000-0000-4000-8000-0000000290c1","turnId":"00000000-0000-4000-8000-0000000290c2","toolCallId":"00000000-0000-4000-8000-0000000290c3","cardOrdinal":1,"cardsShown":4,"band":"match","promptVersionId":"00000000-0000-4000-8000-0000000290c4","dwellMs":5321,"dialogOpenMs":4210,"firstReasonCode":"strong_trajectory","source":"member","proposedActionId":null}'

-- A direct write cannot store a malformed version 5 context either.
set local role provena_migrator;
select throws_ok(format($sql$insert into app.review_actions(sourcing_run_result_id,candidacy_id,action,actor_member_id,occurred_at,decision_context_json)
  values (%L,%L,'approve','00000000-0000-4000-8000-000000029011',pg_catalog.now(),%L)$sql$, :'a7_id', :'a7_cand',
  (:'k5a'::jsonb - 'toolCallId')::text),
  '23514', null, 'the table refuses a version 5 context without its tool call');

set local role provena_web;
select outcome, receipt_json from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', :'a_completed_run_id'::uuid, :'a1_id'::uuid, :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000029071', :'a1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000290501', pg_catalog.gen_random_uuid(), :'k5a'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":"Only adjacent work."}]', :'a1_ce_req')::jsonb) \gset ap_
select is(:'ap_outcome'::text, 'approved', 'Approve stores a pack-panel decision with a version 5 context and a correction');
set local role provena_migrator;
select is((select decision_context_json from app.review_actions where sourcing_run_result_id = :'a1_id'::uuid and action = 'approve'), :'k5a'::jsonb, 'the review action carries the version 5 context exactly as sent');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections corr
  join app.review_actions ra on ra.id = corr.review_action_id
  where ra.sourcing_run_result_id = :'a1_id'::uuid and corr.criterion_evaluation_id = :'a1_ce_req'::uuid
    and corr.human_verdict = 'not' and corr.note = 'Only adjacent work.'),
  1, 'the correction is stored with the decision, as it is for a Sourcing tab decision');
select is((select decision_context_json ->> 'view' from app.review_actions where sourcing_run_result_id = :'a1_id'::uuid and action = 'approve'), 'pack_panel', 'the stored view tells a panel decision from the Sourcing tab''s');

set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', :'a_completed_run_id'::uuid, :'a1_id'::uuid, :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000029071', :'a1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000290501', pg_catalog.gen_random_uuid(), :'k5a'::jsonb, array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":"Only adjacent work."}]', :'a1_ce_req')::jsonb)), 'replayed', 'the same key and context replay');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', :'a_completed_run_id'::uuid, :'a1_id'::uuid, :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000029071', :'a1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000290501', pg_catalog.gen_random_uuid(), (:'k5a'::jsonb || '{"dwellMs":9000,"dialogOpenMs":10}'::jsonb), array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":"Only adjacent work."}]', :'a1_ce_req')::jsonb)), 'replayed', 'an uncertain retry that measured another dwell and dialog time still replays');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', :'a_completed_run_id'::uuid, :'a1_id'::uuid, :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000029071', :'a1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000290501', pg_catalog.gen_random_uuid(), (:'k5a'::jsonb || '{"toolCallId":"00000000-0000-4000-8000-0000000290c9"}'::jsonb), array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":"Only adjacent work."}]', :'a1_ce_req')::jsonb)), 'idempotency_conflict', 'the same key from another tool call conflicts');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', :'a_completed_run_id'::uuid, :'a1_id'::uuid, :'a1_cand'::uuid, :'a1_snap'::uuid, '00000000-0000-4000-8000-000000029071', :'a1_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000290501', pg_catalog.gen_random_uuid(), (:'k5a'::jsonb || '{"cardOrdinal":2}'::jsonb), array['strong_trajectory'], 2, null, pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":"Only adjacent work."}]', :'a1_ce_req')::jsonb)), 'idempotency_conflict', 'the same key from another place in the list conflicts');

-- A malformed version 5 context is refused before anything is written.
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000029071', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000290502', pg_catalog.gen_random_uuid(), (:'k5a'::jsonb - 'conversationId'), array['strong_trajectory'], 2, null, null::jsonb)), 'invalid_request', 'Approve refuses a version 5 context without its conversation');
select is((select outcome from private.approve_reviewed_candidate('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000029071', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000290502', pg_catalog.gen_random_uuid(), (:'k5a'::jsonb || '{"view":"chat"}'::jsonb), array['strong_trajectory'], 2, null, null::jsonb)), 'invalid_request', 'Approve refuses version 5 with the chat view');
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', :'a_completed_run_id'::uuid, :'a2_id'::uuid, :'a2_cand'::uuid, :'a2_snap'::uuid, '00000000-0000-4000-8000-000000029071', :'a2_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000290503', pg_catalog.gen_random_uuid(), 'custom', null, null, null, null, 'Not the right problem space', (:'k5a'::jsonb || '{"dwellMs":86400001}'::jsonb), null::jsonb)), 'invalid_request', 'Reject refuses a dwell beyond one day under version 5');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id = :'a2_id'::uuid)
  + (select pg_catalog.count(*)::integer from app.idempotency_records where scope = 'candidate-review-approve:00000000-0000-4000-8000-000000029011'
      and idempotency_key in ('00000000-0000-4000-8000-000000290502','00000000-0000-4000-8000-000000290503')),
  0, 'a refused version 5 context leaves no review action and no idempotency record');
select is((select review_disposition from app.sourcing_run_results where id = :'a2_id'::uuid), 'pending', 'a refused version 5 context leaves the row pending');

-- Reject stores a version 5 context too, and its corrections.
set local role provena_web;
select outcome, receipt_json from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', :'a_completed_run_id'::uuid, :'a3_id'::uuid, :'a3_cand'::uuid, :'a3_snap'::uuid, '00000000-0000-4000-8000-000000029071', :'a3_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000290504', pg_catalog.gen_random_uuid(), 'custom', null, null, null, null, 'Not the right problem space', (:'k5a'::jsonb || '{"cardOrdinal":3,"band":"match"}'::jsonb), pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a3_ce_req')::jsonb) \gset rj_
select is(:'rj_outcome'::text, 'rejected', 'Reject stores a pack-panel decision with a version 5 context');
select is((select outcome from private.reject_reviewed_candidate('00000000-0000-4000-8000-000000029011', '00000000-0000-4000-8000-000000029001', '00000000-0000-4000-8000-000000029031', :'a_completed_run_id'::uuid, :'a3_id'::uuid, :'a3_cand'::uuid, :'a3_snap'::uuid, '00000000-0000-4000-8000-000000029071', :'a3_lock'::bigint, 'pending', '00000000-0000-4000-8000-000000290504', pg_catalog.gen_random_uuid(), 'custom', null, null, null, null, 'Not the right problem space', (:'k5a'::jsonb || '{"cardOrdinal":3,"band":"match","dwellMs":12}'::jsonb), pg_catalog.format('[{"criterionEvaluationId":"%s","humanVerdict":"not","note":null}]', :'a3_ce_req')::jsonb)), 'replayed', 'a rejection retried with another dwell replays');
set local role provena_migrator;
select is((select decision_context_json from app.review_actions where sourcing_run_result_id = :'a3_id'::uuid and action = 'reject'), (:'k5a'::jsonb || '{"cardOrdinal":3,"band":"match"}'::jsonb), 'the rejection carries the version 5 context exactly as sent');
select is((select pg_catalog.count(*)::integer from app.criterion_verdict_corrections corr
  join app.review_actions ra on ra.id = corr.review_action_id
  where ra.sourcing_run_result_id = :'a3_id'::uuid and corr.criterion_evaluation_id = :'a3_ce_req'::uuid),
  1, 'the rejection stores its correction');
select is((select pg_catalog.count(*)::integer from app.review_actions where sourcing_run_result_id in (:'a1_id'::uuid, :'a3_id'::uuid) and decision_context_json ->> 'schemaVersion' = '5'), 2, 'exactly the two decisions made from the panel carry a version 5 context');

select * from finish();
rollback;
