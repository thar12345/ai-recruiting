-- PRO-449: only judge-passed candidates count toward a sourcing run's match
-- target. A scan still pauses once its provisional matches reach the target;
-- finalize then confirms target_reached when judged matches reach it, or
-- re-opens the same run under a new scan job that continues from the stored
-- cursor. Proves the revision, the three replaced bodies and their grants, the
-- regression (provisional matches at or above the target, every one hidden by
-- the judge, never ends target_reached with no matches), a confirmed target,
-- and a code-only strategy completing target_reached on its first pause.
begin;

select plan(55);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261019064524'
      and revision.minimum_runtime_revision = '20261019064524'
      and revision.release_sha is null
  ),
  'the scan-resumes-after-judgement revision raises the floor to itself'
);

select has_function(
  'private', 'claim_sourcing_run_page', array['uuid', 'integer'],
  'claim_sourcing_run_page keeps its signature'
);
select has_function(
  'private', 'complete_sourcing_run_unchecked',
  array['uuid', 'uuid', 'integer', 'integer', 'bigint', 'text'],
  'complete_sourcing_run_unchecked keeps its signature'
);
select has_function(
  'private', 'finalize_sourcing_run_evaluation_unchecked', array['uuid'],
  'finalize_sourcing_run_evaluation_unchecked keeps its signature'
);

select function_privs_are(
  'private', 'claim_sourcing_run_page', array['uuid', 'integer'],
  'provena_worker', array['EXECUTE'],
  'the worker runtime still claims scan pages'
);
select function_privs_are(
  'private', 'claim_sourcing_run_page', array['uuid', 'integer'],
  'provena_web', array[]::text[],
  'the web runtime cannot claim scan pages'
);
select function_privs_are(
  'private', 'claim_sourcing_run_page', array['uuid', 'integer'],
  'authenticated', array[]::text[],
  'the browser role cannot claim scan pages'
);
select function_privs_are(
  'private', 'complete_sourcing_run',
  array['uuid', 'uuid', 'integer', 'integer', 'bigint', 'text'],
  'provena_worker', array['EXECUTE'],
  'the worker runtime still completes a paged scan'
);
select function_privs_are(
  'private', 'complete_sourcing_run_unchecked',
  array['uuid', 'uuid', 'integer', 'integer', 'bigint', 'text'],
  'provena_worker', array[]::text[],
  'the worker cannot call the unchecked completion body directly'
);
select function_privs_are(
  'private', 'finalize_sourcing_run_evaluation', array['uuid'],
  'provena_worker', array['EXECUTE'],
  'the worker runtime still finalizes an evaluation'
);
select function_privs_are(
  'private', 'finalize_sourcing_run_evaluation_unchecked', array['uuid'],
  'provena_worker', array[]::text[],
  'the worker cannot call the unchecked finalize body directly'
);
select function_privs_are(
  'private', 'finalize_sourcing_run_evaluation', array['uuid'],
  'provena_web', array[]::text[],
  'the web runtime cannot finalize an evaluation'
);

-- ---------------------------------------------------------------------------
-- Row builders. A page row is a code-hidden row, a survivor awaiting the
-- judge (a provisional match), or a survivor of a strategy with no judgement
-- requirement. A judge verdict row is met or hidden.
-- ---------------------------------------------------------------------------

create function pg_temp.scan_row(p_rank integer, p_kind text, p_tag text)
returns jsonb
language sql
as $function$
  select (
    case p_kind
      when 'hidden' then pg_catalog.format(
        $row${"providerRank":%1$s,"providerPersonId":"%2$s","linkedinUrl":null,"firstName":"Hidden","lastName":"P%1$s","fullName":"Hidden P%1$s","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Hidden P%1$s"},"contentChecksum":"%3$s","signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"hidden","checklistEvidence":{"schemaVersion":3,"closeness":0,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"fail","closeness":0,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}}$row$,
        p_rank, p_tag || '-' || p_rank,
        pg_catalog.md5(p_tag || p_rank) || pg_catalog.md5(p_rank || p_tag)
      )
      when 'awaiting' then pg_catalog.format(
        $row${"providerRank":%1$s,"providerPersonId":"%2$s","linkedinUrl":null,"firstName":"Pat","lastName":"P%1$s","fullName":"Pat P%1$s","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat P%1$s"},"contentChecksum":"%3$s","matchRank":%1$s,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}}$row$,
        p_rank, p_tag || '-' || p_rank,
        pg_catalog.md5(p_tag || p_rank) || pg_catalog.md5(p_rank || p_tag)
      )
      else pg_catalog.format(
        $row${"providerRank":%1$s,"providerPersonId":"%2$s","linkedinUrl":null,"firstName":"Code","lastName":"P%1$s","fullName":"Code P%1$s","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Code P%1$s"},"contentChecksum":"%3$s","matchRank":%1$s,"matchScore":90,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":1,"closeness":1,"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":24,"promotions":1,"truncated":false}}]}}$row$,
        p_rank, p_tag || '-' || p_rank,
        pg_catalog.md5(p_tag || p_rank) || pg_catalog.md5(p_rank || p_tag)
      )
    end
  )::jsonb
$function$;

create function pg_temp.scan_rows(p_first integer, p_count integer, p_kind text, p_tag text)
returns jsonb
language sql
as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_temp.scan_row(rank_value, p_kind, p_tag) order by rank_value), '[]'::jsonb)
  from pg_catalog.generate_series(p_first, p_first + p_count - 1) as rank_value
$function$;

create function pg_temp.judge_rows(
  p_rows_json jsonb, p_requirement_criterion_id text, p_preference_criterion_id text, p_met boolean
)
returns jsonb
language sql
as $function$
  select coalesce(pg_catalog.jsonb_agg(
    case when p_met then pg_catalog.jsonb_build_object(
      'resultId', row_value.value ->> 'resultId', 'band', 'match',
      'checklistEvidenceJson', $evidence${"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Built the payments platform."}}]}$evidence$::jsonb,
      'score', 85, 'tier', 1,
      'assessments', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('strategyCriterionId', p_requirement_criterion_id,
          'outcome', 'matched', 'scoreContribution', 0, 'explanation', 'Requirement met.'),
        pg_catalog.jsonb_build_object('strategyCriterionId', p_preference_criterion_id,
          'outcome', 'matched', 'scoreContribution', 100, 'explanation', 'Clear evidence of ambition.')
      )
    )
    else pg_catalog.jsonb_build_object(
      'resultId', row_value.value ->> 'resultId', 'band', 'hidden',
      'checklistEvidenceJson', $evidence${"schemaVersion":5,"closeness":0,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"fail","closeness":0,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"not","explanation":"No payments-related work in the profile."}}]}$evidence$::jsonb,
      'score', null, 'tier', null, 'assessments', '[]'::jsonb
    ) end
    order by row_value.ordinality
  ), '[]'::jsonb)
  from pg_catalog.jsonb_array_elements(p_rows_json) with ordinality as row_value(value, ordinality)
$function$;

-- ---------------------------------------------------------------------------
-- Fixtures: one active Member and Company, a Role with a judgement-bearing
-- checklist strategy (an employer requirement checked in code, a payments
-- requirement checked by the judge), and a Role with a code-only strategy.
-- ---------------------------------------------------------------------------

grant provena_worker to postgres with inherit false, set true;

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000021601');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000021602',
  '00000000-0000-4000-8000-000000021601',
  'scan-resume-fixture@example.com',
  'Scan Resume Fixture'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000021603',
  'Scan Resume Fixture Co',
  'scan-resume-fixture-co',
  'America/New_York',
  '00000000-0000-4000-8000-000000021602'
);

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values
  ('00000000-0000-4000-8000-000000021604', '00000000-0000-4000-8000-000000021603',
   'Judged Role', 'active'::app.role_status, 'America/New_York',
   '00000000-0000-4000-8000-000000021602'),
  ('00000000-0000-4000-8000-000000021611', '00000000-0000-4000-8000-000000021603',
   'Code Only Role', 'active'::app.role_status, 'America/New_York',
   '00000000-0000-4000-8000-000000021602');

insert into app.role_brains (id, role_id)
values
  ('00000000-0000-4000-8000-000000021605', '00000000-0000-4000-8000-000000021604'),
  ('00000000-0000-4000-8000-000000021612', '00000000-0000-4000-8000-000000021611');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values
  ('00000000-0000-4000-8000-000000021606', '00000000-0000-4000-8000-000000021605',
   1, 'human_edit'::app.brain_version_source, 1, 'scan-resume-judged-checksum', '{}'::jsonb,
   '00000000-0000-4000-8000-000000021602'),
  ('00000000-0000-4000-8000-000000021613', '00000000-0000-4000-8000-000000021612',
   1, 'human_edit'::app.brain_version_source, 1, 'scan-resume-code-checksum', '{}'::jsonb,
   '00000000-0000-4000-8000-000000021602');

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000021606',
  latest_approved_version_id = '00000000-0000-4000-8000-000000021606'
where id = '00000000-0000-4000-8000-000000021605';

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000021613',
  latest_approved_version_id = '00000000-0000-4000-8000-000000021613'
where id = '00000000-0000-4000-8000-000000021612';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values
  ('00000000-0000-4000-8000-000000021607', '00000000-0000-4000-8000-000000021604',
   '00000000-0000-4000-8000-000000021608', '00000000-0000-4000-8000-000000021608'),
  ('00000000-0000-4000-8000-000000021614', '00000000-0000-4000-8000-000000021611',
   '00000000-0000-4000-8000-000000021615', '00000000-0000-4000-8000-000000021615');

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000021608',
  '00000000-0000-4000-8000-000000021607',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000021606',
  ('{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable",' ||
    '"ranking":[{"kind":"judgement","text":"Seems ambitious","weight":"medium","signal":null,"values":null,"companyIds":null,"min":null,"max":null}],' ||
    '"requirements":[' ||
      '{"id":"employer-acme","label":"Worked at Acme","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"},' ||
      '{"id":"payments-infra","label":"Worked on payments infrastructure","rule":{"kind":"judgement","text":"has worked on payments infrastructure"},"allowance":{"min":null,"max":null},"origin":"agent"}' ||
    '],"definitions":[],"notes":{"assumptions":[],"answers":[]}}')::jsonb,
  'Employer Acme plus payments infra judgement',
  'One judgement preference',
  'Synthetic PRO-449 judgement fixture.',
  '00000000-0000-4000-8000-000000021602'
), (
  '00000000-0000-4000-8000-000000021615',
  '00000000-0000-4000-8000-000000021614',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000021613',
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme',
  'No preferences yet',
  'Synthetic PRO-449 code-only fixture.',
  '00000000-0000-4000-8000-000000021602'
);

-- ---------------------------------------------------------------------------
-- Scenario A, the ticket's regression. A run asks for 25 matches. Page 1
-- persists 26 survivors awaiting the judge (26 provisional matches, over the
-- target) and one code-hidden row. The scan pauses, the judge hides every
-- survivor, and the run must keep scanning rather than end target_reached
-- with no matches.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000021602', '00000000-0000-4000-8000-000000021601',
  '00000000-0000-4000-8000-000000021604', '00000000-0000-4000-8000-000000021608',
  0, 100, null, 'r-resume-a', pg_catalog.gen_random_uuid(),
  25, 250000
) \gset a_request_

select is(:'a_request_outcome'::text, 'created', 'the judgement-bearing strategy admits a 25-match request');

update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select claim_token, page_id
from private.claim_sourcing_run_page(:'a_request_job_id'::uuid, 1)
\gset a_claim1_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'a_request_job_id'::uuid, :'a_claim1_claim_token'::uuid, :'a_claim1_page_id'::uuid
) \gset a_dispatch1_

select outcome, persisted_count
from private.persist_sourcing_run_chunk(
  :'a_request_job_id'::uuid, :'a_claim1_claim_token'::uuid,
  pg_temp.scan_rows(1, 1, 'hidden', 'a1') || pg_temp.scan_rows(2, 26, 'awaiting', 'a1')
) \gset a_chunk1_

select is(
  :'a_chunk1_outcome'::text || ':' || :'a_chunk1_persisted_count'::text,
  'persisted:27',
  'page 1 persists one code-hidden row and 26 survivors'
);

select outcome, match_count
from private.settle_sourcing_run_page(
  :'a_request_job_id'::uuid, :'a_claim1_claim_token'::uuid, :'a_claim1_page_id'::uuid,
  'persisted', 100, 1500, 'cursor-1', 'more_available', 500, null,
  '[{"id":"employer-acme","passedCount":26},{"id":"payments-infra","passedCount":0}]'::jsonb
) \gset a_settle1_

select is(
  :'a_settle1_match_count'::integer, 26,
  'the 26 rows awaiting the judge count as provisional matches, above the target of 25'
);

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'a_request_job_id'::uuid, 2)
\gset a_stop1_

select is(
  :'a_stop1_outcome'::text || ':' || :'a_stop1_stop_reason'::text,
  'stop:target_reached',
  'the next page claim pauses the scan on the provisional target'
);

select outcome, run_id
from private.complete_sourcing_run(
  :'a_request_job_id'::uuid, :'a_stop1_claim_token'::uuid, 0, 0, null,
  :'a_stop1_stop_reason'::text
) \gset a_complete1_

select is(
  :'a_complete1_outcome'::text, 'evaluating',
  'the paused scan moves to evaluating so the judge can decide the 26 rows'
);

select is(
  (select status::text || ':' || stop_reason from app.sourcing_runs
    where id = :'a_request_run_id'::uuid),
  'evaluating:target_reached',
  'the pause keeps the target_reached stop reason while the run is evaluating'
);

select id as a_eval1_job_id, attempt_number as a_eval1_attempt
from app.job_runs
where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'a_request_run_id'::uuid
\gset

select is(:'a_eval1_attempt'::integer, 1, 'the first evaluation job is attempt 1');

select outcome, batch_count
from private.begin_sourcing_run_evaluation(:'a_eval1_job_id'::uuid)
\gset a_begin1_

select is(
  :'a_begin1_outcome'::text || ':' || :'a_begin1_batch_count'::text,
  'claimed:2',
  'the evaluation cohorts the 26 awaiting rows into two batches'
);

select outcome, ai_run_id, claim_token, rows_json
from private.begin_sourcing_judgement_batch(:'a_eval1_job_id'::uuid, 0)
\gset a_batch0_

select outcome, scored_count
from private.settle_sourcing_judgement_batch(
  :'a_eval1_job_id'::uuid, 0, :'a_batch0_ai_run_id'::uuid, :'a_batch0_claim_token'::uuid,
  pg_temp.judge_rows(:'a_batch0_rows_json'::jsonb, null, null, false),
  '{"expectedCount":25,"validCount":25,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 300, 150, 0, 1
) \gset a_settle_batch0_

select outcome, ai_run_id, claim_token, rows_json
from private.begin_sourcing_judgement_batch(:'a_eval1_job_id'::uuid, 1)
\gset a_batch1_

select outcome, scored_count
from private.settle_sourcing_judgement_batch(
  :'a_eval1_job_id'::uuid, 1, :'a_batch1_ai_run_id'::uuid, :'a_batch1_claim_token'::uuid,
  pg_temp.judge_rows(:'a_batch1_rows_json'::jsonb, null, null, false),
  '{"expectedCount":1,"validCount":1,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 300, 150, 0, 1
) \gset a_settle_batch1_

select is(
  :'a_settle_batch0_outcome'::text || ':' || :'a_settle_batch0_scored_count'::text || ' '
    || :'a_settle_batch1_outcome'::text || ':' || :'a_settle_batch1_scored_count'::text,
  'settled:25 settled:1',
  'the judge settles both batches, hiding all 26 survivors'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'a_request_run_id'::uuid and band = 'hidden'
  ),
  27,
  'all 27 rows of page 1 are now hidden'
);

select outcome, run_id, scored_count, eligible_count
from private.finalize_sourcing_run_evaluation(:'a_eval1_job_id'::uuid)
\gset a_final1_

select is(
  :'a_final1_outcome'::text, 'scan_resumed',
  'zero judged matches against a target of 25 re-opens the scan instead of completing it'
);

select is(
  (
    select status::text || ':' || coalesce(stop_reason, 'null') || ':' || coalesce(failure_code, 'null')
      || ':' || match_count::text || ':' || near_miss_count::text || ':' || hidden_count::text
      || ':' || (completed_at is null)::text
    from app.sourcing_runs where id = :'a_request_run_id'::uuid
  ),
  'running:null:null:0:0:27:true',
  'the run is running again with no stop reason and counts recomputed from judged bands'
);

select id as a_scan2_job_id
from app.job_runs
where job_type = 'execute-sourcing-scan-v1' and subject_id = :'a_request_run_id'::uuid
  and attempt_number = 2
\gset

select is(
  (select job_run_id from app.sourcing_runs where id = :'a_request_run_id'::uuid),
  :'a_scan2_job_id'::uuid,
  'the run points at the new scan job'
);

select is(
  (
    select j2.status::text || ':' || (j2.idempotency_key = j1.idempotency_key)::text
      || ':' || (j2.input_json = j1.input_json)::text || ':' || (j2.workload_lane = j1.workload_lane)::text
      || ':' || j2.execution_attempt_count::text
    from app.job_runs j2, app.job_runs j1
    where j2.id = :'a_scan2_job_id'::uuid and j1.id = :'a_request_job_id'::uuid
  ),
  'pending:true:true:true:0',
  'the new scan job is pending, numbered attempt 2, and carries the original idempotency key, input and lane'
);

select is(
  (select status::text from app.job_runs where id = :'a_request_job_id'::uuid),
  'succeeded',
  'the first scan job stays succeeded'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id = :'a_request_run_id'::uuid
      and event_type = 'provena/sourcing-scan.requested.v1'
  ),
  2,
  'the run has its original scan request and exactly one re-opened scan request'
);

select is(
  (
    select payload_json ->> 'recordId' || ':' || (payload_json ->> 'companyId') || ':'
      || (payload_json ->> 'roleId') || ':' || idempotency_key
    from app.outbox_events
    where aggregate_id = :'a_request_run_id'::uuid
      and event_type = 'provena/sourcing-scan.requested.v1'
      and payload_json ->> 'recordId' = :'a_scan2_job_id'
  ),
  :'a_scan2_job_id' || ':00000000-0000-4000-8000-000000021603:00000000-0000-4000-8000-000000021604'
    || ':sourcing-scan.requested.v1:' || :'a_scan2_job_id',
  'the re-opened scan request carries identifiers only and the new job id as its record'
);

select is(
  (
    select status::text || ':' || (output_summary_json ->> 'scanResumed') || ':'
      || (output_summary_json ->> 'nextScanJobId')
    from app.job_runs where id = :'a_eval1_job_id'::uuid
  ),
  'succeeded:true:' || :'a_scan2_job_id',
  'the evaluation job succeeds and records the scan it re-opened'
);

select is(
  (select outcome from private.finalize_sourcing_run_evaluation(:'a_eval1_job_id'::uuid)),
  'replayed',
  'finalizing the same evaluation again replays without a second scan job'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.job_runs
    where job_type = 'execute-sourcing-scan-v1' and subject_id = :'a_request_run_id'::uuid
  ),
  2,
  'a replayed finalize leaves exactly two scan jobs'
);

-- The re-opened job's first claim activates it and walks the persisted page.
set local role provena_worker;

select outcome
from private.claim_sourcing_run_page(:'a_scan2_job_id'::uuid, 1)
\gset a_walk_

set local role provena_migrator;

select is(
  :'a_walk_outcome'::text, 'already_persisted',
  'the re-opened job reads the page the first job persisted as already_persisted'
);

select is(
  (
    select j.status::text || ':' || j.execution_attempt_count::text || ':'
      || (j.started_at is not null)::text || ':' || r.status::text
    from app.job_runs j join app.sourcing_runs r on r.job_run_id = j.id
    where j.id = :'a_scan2_job_id'::uuid
  ),
  'processing:1:true:running',
  'that first claim activates the pending job on its already running run'
);

select outcome, job_id
from private.claim_sourcing_run_page(:'a_request_job_id'::uuid, 1)
\gset a_old_claim_

select is(
  :'a_old_claim_outcome'::text, 'already_settled',
  'the first, succeeded scan job can no longer claim pages'
);

update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select outcome, page_id, page_ordinal, cursor_in, claim_token
from private.claim_sourcing_run_page(:'a_scan2_job_id'::uuid, 2)
\gset a_claim2_

select is(
  :'a_claim2_outcome'::text || ':' || :'a_claim2_page_ordinal'::text || ':' || :'a_claim2_cursor_in'::text,
  'page:2:cursor-1',
  'the re-opened scan claims page 2 from the stored cursor, not a stop'
);

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'a_scan2_job_id'::uuid, :'a_claim2_claim_token'::uuid, :'a_claim2_page_id'::uuid
) \gset a_dispatch2_

select outcome, persisted_count
from private.persist_sourcing_run_chunk(
  :'a_scan2_job_id'::uuid, :'a_claim2_claim_token'::uuid,
  pg_temp.scan_rows(101, 3, 'awaiting', 'a2')
) \gset a_chunk2_

select outcome, match_count
from private.settle_sourcing_run_page(
  :'a_scan2_job_id'::uuid, :'a_claim2_claim_token'::uuid, :'a_claim2_page_id'::uuid,
  'persisted', 3, 90, null, 'provider_exhausted', 500, null,
  '[{"id":"employer-acme","passedCount":3},{"id":"payments-infra","passedCount":0}]'::jsonb
) \gset a_settle2_

select is(
  :'a_chunk2_persisted_count'::text || ':' || :'a_settle2_match_count'::text,
  '3:3',
  'page 2 persists three more survivors; only they count as provisional matches'
);

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'a_scan2_job_id'::uuid, 3)
\gset a_stop2_

select is(
  :'a_stop2_outcome'::text || ':' || :'a_stop2_stop_reason'::text,
  'stop:pool_exhausted',
  'with three provisional matches against a target of 25 the scan stops on the pool, not the target'
);

select outcome
from private.complete_sourcing_run(
  :'a_scan2_job_id'::uuid, :'a_stop2_claim_token'::uuid, 0, 0, null,
  :'a_stop2_stop_reason'::text
) \gset a_complete2_

select is(:'a_complete2_outcome'::text, 'evaluating', 'the second pause evaluates the three new survivors');

select is(
  (
    select pg_catalog.string_agg(attempt_number::text || ':' || status::text, ',' order by attempt_number)
    from app.job_runs
    where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'a_request_run_id'::uuid
  ),
  '1:succeeded,2:pending',
  'the second pause appends evaluation attempt 2 beside the succeeded attempt 1'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id = :'a_request_run_id'::uuid
      and event_type = 'provena/sourcing-run.evaluation.requested.v1'
  ),
  2,
  'each pause enqueues its own evaluation request'
);

select is(
  (
    select o.payload_json ->> 'recordId' = j.id::text
    from app.outbox_events o
    join app.job_runs j on j.job_type = 'evaluate-sourcing-run-v1'
      and j.subject_id = o.aggregate_id and j.attempt_number = 2
    where o.aggregate_id = :'a_request_run_id'::uuid
      and o.event_type = 'provena/sourcing-run.evaluation.requested.v1'
      and o.payload_json ->> 'recordId' = j.id::text
  ),
  true,
  'the second evaluation request names the evaluation job that was inserted'
);

select id as a_eval2_job_id
from app.job_runs
where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'a_request_run_id'::uuid
  and attempt_number = 2
\gset

select outcome, batch_count
from private.begin_sourcing_run_evaluation(:'a_eval2_job_id'::uuid)
\gset a_begin2_

select is(
  :'a_begin2_outcome'::text || ':' || :'a_begin2_batch_count'::text,
  'claimed:1',
  'the second evaluation cohorts only the three new survivors, never the judged rows'
);

select outcome, ai_run_id, claim_token, rows_json
from private.begin_sourcing_judgement_batch(:'a_eval2_job_id'::uuid, 0)
\gset a_batch2_

select outcome
from private.settle_sourcing_judgement_batch(
  :'a_eval2_job_id'::uuid, 0, :'a_batch2_ai_run_id'::uuid, :'a_batch2_claim_token'::uuid,
  pg_temp.judge_rows(:'a_batch2_rows_json'::jsonb, null, null, false),
  '{"expectedCount":3,"validCount":3,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 300, 150, 0, 1
) \gset a_settle_batch2_

select outcome, run_id
from private.finalize_sourcing_run_evaluation(:'a_eval2_job_id'::uuid)
\gset a_final2_

select is(
  :'a_final2_outcome'::text, 'completed',
  'with the pool exhausted the second finalize completes the run'
);

select is(
  (
    select status::text || ':' || stop_reason || ':' || match_count::text || ':'
      || near_miss_count::text || ':' || hidden_count::text
    from app.sourcing_runs where id = :'a_request_run_id'::uuid
  ),
  'completed:pool_exhausted:0:0:30',
  'the run ends pool_exhausted with no matches, never target_reached with none'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.job_runs
    where job_type = 'execute-sourcing-scan-v1' and subject_id = :'a_request_run_id'::uuid
  ),
  2,
  'no further scan job was opened once the pool was exhausted'
);

-- ---------------------------------------------------------------------------
-- Scenario B. The judge passes 25 of 26 survivors: judged matches reach the
-- target of 25, so the pause is confirmed as target_reached and the scan is
-- not re-opened.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000021602', '00000000-0000-4000-8000-000000021601',
  '00000000-0000-4000-8000-000000021604', '00000000-0000-4000-8000-000000021608',
  0, 100, null, 'r-resume-b', pg_catalog.gen_random_uuid(),
  25, 250000
) \gset b_request_

select is(:'b_request_outcome'::text, 'created', 'the finished run frees the Role for a second 25-match request');

update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select claim_token, page_id
from private.claim_sourcing_run_page(:'b_request_job_id'::uuid, 1)
\gset b_claim1_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'b_request_job_id'::uuid, :'b_claim1_claim_token'::uuid, :'b_claim1_page_id'::uuid
) \gset b_dispatch1_

select outcome
from private.persist_sourcing_run_chunk(
  :'b_request_job_id'::uuid, :'b_claim1_claim_token'::uuid,
  pg_temp.scan_rows(1, 1, 'hidden', 'b1') || pg_temp.scan_rows(2, 26, 'awaiting', 'b1')
) \gset b_chunk1_

select outcome
from private.settle_sourcing_run_page(
  :'b_request_job_id'::uuid, :'b_claim1_claim_token'::uuid, :'b_claim1_page_id'::uuid,
  'persisted', 100, 1500, 'cursor-b1', 'more_available', 500, null,
  '[{"id":"employer-acme","passedCount":26},{"id":"payments-infra","passedCount":0}]'::jsonb
) \gset b_settle1_

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'b_request_job_id'::uuid, 2)
\gset b_stop1_

select outcome
from private.complete_sourcing_run(
  :'b_request_job_id'::uuid, :'b_stop1_claim_token'::uuid, 0, 0, null,
  :'b_stop1_stop_reason'::text
) \gset b_complete1_

select is(
  :'b_stop1_stop_reason'::text || ':' || :'b_complete1_outcome'::text,
  'target_reached:evaluating',
  'the second run also pauses on its provisional target'
);

select id as b_eval_job_id
from app.job_runs
where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'b_request_run_id'::uuid
\gset

select outcome
from private.begin_sourcing_run_evaluation(:'b_eval_job_id'::uuid)
\gset b_begin_

select outcome, ai_run_id, claim_token, criteria_json, rows_json
from private.begin_sourcing_judgement_batch(:'b_eval_job_id'::uuid, 0)
\gset b_batch0_

select criterion.value ->> 'strategyCriterionId' as b_requirement_criterion_id
from pg_catalog.jsonb_array_elements(:'b_batch0_criteria_json'::jsonb) criterion(value)
where criterion.value ->> 'role' = 'requirement'
\gset

select criterion.value ->> 'strategyCriterionId' as b_preference_criterion_id
from pg_catalog.jsonb_array_elements(:'b_batch0_criteria_json'::jsonb) criterion(value)
where criterion.value ->> 'role' = 'preference'
\gset

select outcome, scored_count
from private.settle_sourcing_judgement_batch(
  :'b_eval_job_id'::uuid, 0, :'b_batch0_ai_run_id'::uuid, :'b_batch0_claim_token'::uuid,
  pg_temp.judge_rows(:'b_batch0_rows_json'::jsonb, :'b_requirement_criterion_id', :'b_preference_criterion_id', true),
  '{"expectedCount":25,"validCount":25,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 300, 150, 0, 1
) \gset b_settle_batch0_

select outcome, ai_run_id, claim_token, rows_json
from private.begin_sourcing_judgement_batch(:'b_eval_job_id'::uuid, 1)
\gset b_batch1_

select outcome, scored_count
from private.settle_sourcing_judgement_batch(
  :'b_eval_job_id'::uuid, 1, :'b_batch1_ai_run_id'::uuid, :'b_batch1_claim_token'::uuid,
  pg_temp.judge_rows(:'b_batch1_rows_json'::jsonb, null, null, false),
  '{"expectedCount":1,"validCount":1,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 300, 150, 0, 1
) \gset b_settle_batch1_

select is(
  :'b_settle_batch0_scored_count'::text || ':' || :'b_settle_batch1_scored_count'::text,
  '25:1',
  'the judge admits 25 survivors and hides the last one'
);

select outcome, run_id
from private.finalize_sourcing_run_evaluation(:'b_eval_job_id'::uuid)
\gset b_final_

select is(:'b_final_outcome'::text, 'completed', 'judged matches equal to the target complete the run');

select is(
  (
    select status::text || ':' || stop_reason || ':' || match_count::text || ':'
      || near_miss_count::text || ':' || hidden_count::text
    from app.sourcing_runs where id = :'b_request_run_id'::uuid
  ),
  'completed:target_reached:25:0:2',
  'the run ends target_reached with the 25 judged matches'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.job_runs
    where job_type = 'execute-sourcing-scan-v1' and subject_id = :'b_request_run_id'::uuid
  ) || ':' || (
    select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id = :'b_request_run_id'::uuid
      and event_type = 'provena/sourcing-scan.requested.v1'
  ),
  '1:1',
  'a confirmed target opens no further scan job or scan request'
);

-- ---------------------------------------------------------------------------
-- Scenario C. A strategy with no judgement requirement has nothing awaiting
-- the judge: the scan completes target_reached at its first pause, with no
-- evaluation, exactly as before.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000021602', '00000000-0000-4000-8000-000000021601',
  '00000000-0000-4000-8000-000000021611', '00000000-0000-4000-8000-000000021615',
  0, 100, null, 'r-resume-c', pg_catalog.gen_random_uuid(),
  25, 250000
) \gset c_request_

update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select claim_token, page_id
from private.claim_sourcing_run_page(:'c_request_job_id'::uuid, 1)
\gset c_claim1_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'c_request_job_id'::uuid, :'c_claim1_claim_token'::uuid, :'c_claim1_page_id'::uuid
) \gset c_dispatch1_

select outcome, persisted_count
from private.persist_sourcing_run_chunk(
  :'c_request_job_id'::uuid, :'c_claim1_claim_token'::uuid,
  pg_temp.scan_rows(1, 25, 'code_match', 'c1')
) \gset c_chunk1_

select outcome, match_count
from private.settle_sourcing_run_page(
  :'c_request_job_id'::uuid, :'c_claim1_claim_token'::uuid, :'c_claim1_page_id'::uuid,
  'persisted', 100, 1500, 'cursor-c1', 'more_available', 500, null,
  '[{"id":"r1","passedCount":25}]'::jsonb
) \gset c_settle1_

select is(
  :'c_chunk1_persisted_count'::text || ':' || :'c_settle1_match_count'::text,
  '25:25',
  'a code-only page persists 25 matches'
);

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'c_request_job_id'::uuid, 2)
\gset c_stop1_

select outcome
from private.complete_sourcing_run(
  :'c_request_job_id'::uuid, :'c_stop1_claim_token'::uuid, 0, 0, null,
  :'c_stop1_stop_reason'::text
) \gset c_complete1_

select is(
  :'c_stop1_outcome'::text || ':' || :'c_stop1_stop_reason'::text || ':' || :'c_complete1_outcome'::text,
  'stop:target_reached:completed',
  'a code-only strategy completes target_reached at the first pause'
);

select is(
  (
    select status::text || ':' || stop_reason || ':' || match_count::text
    from app.sourcing_runs where id = :'c_request_run_id'::uuid
  ) || ':' || (
    select pg_catalog.count(*)::integer from app.job_runs
    where job_type in ('evaluate-sourcing-run-v1', 'execute-sourcing-scan-v1')
      and subject_id = :'c_request_run_id'::uuid
  ),
  'completed:target_reached:25:1',
  'no evaluation job and no second scan job exist for the code-only run'
);

select * from finish();
rollback;
