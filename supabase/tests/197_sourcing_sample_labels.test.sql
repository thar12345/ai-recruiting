-- PRO-351: the calibration labelling doors. private.load_sourcing_label_queue
-- lists the samples PRO-350 draws that a Member can still label, with the same
-- gates the review doors use, and never the band, the sample kind or a judge
-- verdict. private.label_sourcing_sample stores a Member's set of labels,
-- sets labelled_at on the sample and writes nothing else on it, and never
-- touches the review pipeline. The fixture uses the real request, claim,
-- persist, judgement-settle, finalize and draw doors.
begin;

select plan(105);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

-- ---------------------------------------------------------------------------
-- Structure, privileges and the revision row
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261012151000'
      and revision.minimum_runtime_revision = '20261012150000'
      and revision.release_sha is null
  ),
  'the sample labels revision is additive over the retired review skip floor'
);

select has_table('app', 'sourcing_sample_labels', 'the labels table exists');
select columns_are(
  'app', 'sourcing_sample_labels',
  array['id', 'sample_id', 'strategy_version_id', 'strategy_criterion_id', 'verdict',
    'overall_would_approve', 'note', 'actor_member_id', 'occurred_at', 'recorded_at'],
  'the labels table has exactly its ten columns'
);
select is(
  (
    select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.sourcing_sample_labels'::pg_catalog.regclass
  ),
  array[
    'sourcing_sample_labels_actor_fkey',
    'sourcing_sample_labels_criterion_fkey',
    'sourcing_sample_labels_note_check',
    'sourcing_sample_labels_pkey',
    'sourcing_sample_labels_sample_criterion_actor_key',
    'sourcing_sample_labels_sample_fkey',
    'sourcing_sample_labels_shape_check',
    'sourcing_sample_labels_timing_check',
    'sourcing_sample_labels_verdict_check'
  ],
  'the labels table carries its named constraints'
);
select ok(
  exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.sourcing_label_samples'::pg_catalog.regclass
      and constraint_row.conname = 'sourcing_label_samples_id_version_key'
  ),
  'the samples table carries the composite key a label references'
);
select has_trigger(
  'app', 'sourcing_sample_labels', 'sourcing_sample_labels_immutable',
  'the labels table is immutable'
);
select ok(
  (
    select relation.relrowsecurity
    from pg_catalog.pg_class as relation
    where relation.oid = 'app.sourcing_sample_labels'::pg_catalog.regclass
  ),
  'row-level security is enabled on the labels table'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_class as relation
    cross join lateral (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
    cross join lateral (values ('select'), ('insert'), ('update'), ('delete'))
      as privilege(privilege_name)
    where relation.oid = 'app.sourcing_sample_labels'::pg_catalog.regclass
      and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)
  ),
  0,
  'runtime roles hold no privilege on the labels table'
);
select is(
  (
    select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
    from pg_catalog.pg_policy as policy
    where policy.polrelid = 'app.sourcing_sample_labels'::pg_catalog.regclass
  ),
  array['backup_select', 'sourcing_sample_labels_dataset_reader_select'],
  'only the backup and dataset reader read policies exist on the labels table'
);
select ok(
  pg_catalog.has_table_privilege('provena_backup', 'app.sourcing_sample_labels', 'select'),
  'the backup role can read the labels table'
);

select has_function(
  'private', 'load_sourcing_label_queue',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer'],
  'the queue door exists'
);
select has_function(
  'private', 'label_sourcing_sample',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'jsonb', 'boolean', 'text', 'uuid', 'uuid'],
  'the label door exists'
);
select has_function(
  'private', 'sample_criterion_verdicts_v1_valid', array['jsonb'],
  'the verdict shape helper exists'
);
select function_privs_are(
  'private', 'load_sourcing_label_queue',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer'],
  'provena_web', array['EXECUTE'], 'the web runtime can call the queue door'
);
select function_privs_are(
  'private', 'label_sourcing_sample',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'jsonb', 'boolean', 'text', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can call the label door'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from (values ('provena_worker'), ('authenticated'), ('anon'), ('provena_backup'), ('service_role'))
      as denied_role(role_name)
    cross join (values
      ('private.load_sourcing_label_queue(uuid,uuid,uuid,uuid,integer)'),
      ('private.label_sourcing_sample(uuid,uuid,uuid,uuid,uuid,jsonb,boolean,text,uuid,uuid)')
    ) as door(signature)
    where pg_catalog.has_function_privilege(denied_role.role_name, door.signature, 'execute')
  ),
  0,
  'no other role can call either door'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from (values ('provena_web'), ('provena_worker'), ('authenticated'), ('anon'),
      ('provena_backup'), ('service_role')) as denied_role(role_name)
    where pg_catalog.has_function_privilege(
      denied_role.role_name, 'private.sample_criterion_verdicts_v1_valid(jsonb)', 'execute')
  ),
  0,
  'no application role can call the verdict shape helper'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as proc
    join pg_catalog.pg_namespace as namespace on namespace.oid = proc.pronamespace
    where namespace.nspname = 'private'
      and proc.proname in ('load_sourcing_label_queue', 'label_sourcing_sample',
        'sample_criterion_verdicts_v1_valid')
      and (proc.proacl is null or exists (
        select 1 from pg_catalog.aclexplode(proc.proacl) as acl where acl.grantee = 0))
  ),
  0,
  'no labelling function is executable by PUBLIC'
);

-- ---------------------------------------------------------------------------
-- The verdict shape helper
-- ---------------------------------------------------------------------------

set local role provena_migrator;

select is(
  private.sample_criterion_verdicts_v1_valid(
    '[{"strategyCriterionId":"00000000-0000-4000-8000-000000019781","verdict":"met"}]'::jsonb),
  true, 'one verdict is valid');
select is(
  private.sample_criterion_verdicts_v1_valid('[]'::jsonb),
  true, 'no verdicts is valid');
select is(
  private.sample_criterion_verdicts_v1_valid(
    '[{"strategyCriterionId":"00000000-0000-4000-8000-00000001978A","verdict":"not_enough_evidence"}]'::jsonb),
  true, 'an upper-case criterion id is valid');
select is(private.sample_criterion_verdicts_v1_valid(null), false, 'null is refused');
select is(private.sample_criterion_verdicts_v1_valid('{}'::jsonb), false, 'an object is refused');
select is(
  private.sample_criterion_verdicts_v1_valid(
    '[{"strategyCriterionId":"00000000-0000-4000-8000-000000019781","verdict":"maybe"}]'::jsonb),
  false, 'a verdict outside the judge vocabulary is refused');
select is(
  private.sample_criterion_verdicts_v1_valid(
    '[{"strategyCriterionId":"00000000-0000-4000-8000-00000001978a","verdict":"met"},{"strategyCriterionId":"00000000-0000-4000-8000-00000001978A","verdict":"not"}]'::jsonb),
  false, 'one criterion twice in another letter case is refused');
select is(
  private.sample_criterion_verdicts_v1_valid(
    '[{"strategyCriterionId":"not-a-uuid","verdict":"met"}]'::jsonb),
  false, 'a criterion id that is not a uuid is refused');
select is(
  private.sample_criterion_verdicts_v1_valid(
    '[{"strategyCriterionId":"00000000-0000-4000-8000-000000019781"}]'::jsonb),
  false, 'a verdict without its verdict key is refused');
select is(
  private.sample_criterion_verdicts_v1_valid(
    '[{"strategyCriterionId":"00000000-0000-4000-8000-000000019781","verdict":"met","agrees":true}]'::jsonb),
  false, 'a verdict with an extra key is refused');
select is(
  private.sample_criterion_verdicts_v1_valid(
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'strategyCriterionId', pg_catalog.format('00000000-0000-4000-8000-%s', pg_catalog.lpad(series.i::text, 12, '0')),
      'verdict', 'met'))
     from pg_catalog.generate_series(1, 12) as series(i))),
  true, 'twelve verdicts are valid');
select is(
  private.sample_criterion_verdicts_v1_valid(
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'strategyCriterionId', pg_catalog.format('00000000-0000-4000-8000-%s', pg_catalog.lpad(series.i::text, 12, '0')),
      'verdict', 'met'))
     from pg_catalog.generate_series(1, 13) as series(i))),
  false, 'thirteen verdicts are refused');

-- ---------------------------------------------------------------------------
-- Fixtures: one Role with a judged strategy (a requirement and a preference)
-- and a completed run of 6 judged rows (3 matches, 3 near misses) and 4
-- hidden rows
-- ---------------------------------------------------------------------------

reset role;

insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000019701'),
  ('00000000-0000-4000-8000-000000019702');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    'sample-labels-one@example.test', 'Sample Labeller One'),
  ('00000000-0000-4000-8000-000000019712', '00000000-0000-4000-8000-000000019702',
    'sample-labels-two@example.test', 'Sample Labeller Two');

insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000019721', 'Sample Labels Fixture Co', 'sample-labels-fixture-co',
    'America/New_York', '00000000-0000-4000-8000-000000019711');

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000019731', '00000000-0000-4000-8000-000000019721',
    'Sample Labels Role', 'active'::app.role_status, 'America/New_York',
    '00000000-0000-4000-8000-000000019711');

insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000019741', '00000000-0000-4000-8000-000000019731');

insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id) values
  ('00000000-0000-4000-8000-000000019751', '00000000-0000-4000-8000-000000019741', 1,
    'human_edit'::app.brain_version_source, 1, 'sample-labels-fixture-checksum', '{}'::jsonb,
    '00000000-0000-4000-8000-000000019711');

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000019751',
  latest_approved_version_id = '00000000-0000-4000-8000-000000019751'
where id = '00000000-0000-4000-8000-000000019741';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id) values
  ('00000000-0000-4000-8000-000000019761', '00000000-0000-4000-8000-000000019731',
    '00000000-0000-4000-8000-000000019771', '00000000-0000-4000-8000-000000019771');

insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000019771', '00000000-0000-4000-8000-000000019761', 1,
  'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000019751',
  '{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[{"kind":"judgement","text":"Seems ambitious","weight":"medium","signal":null,"values":null,"companyIds":null,"min":null,"max":null}],"requirements":[{"id":"employer-acme","label":"Worked at Acme","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"},{"id":"payments-infra","label":"Worked on payments infrastructure","rule":{"kind":"judgement","text":"has worked on payments infrastructure"},"allowance":{"min":null,"max":null},"origin":"agent"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer Acme plus payments infra judgement', 'One judgement preference',
  'Synthetic PRO-351 fixture.', '00000000-0000-4000-8000-000000019711'
);

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
  '00000000-0000-4000-8000-000000019731', '00000000-0000-4000-8000-000000019771',
  (select lock_version from app.strategies where id = '00000000-0000-4000-8000-000000019761'),
  100, null, 'r-sample-labels', pg_catalog.gen_random_uuid(), 50, 3500
) \gset request_
select is(:'request_outcome'::text, 'created', 'a run on the judged strategy is requested');

select claim_token, run_id, page_id
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 1) \gset claim_
select outcome
from private.mark_sourcing_run_page_dispatched(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'claim_page_id'::uuid) \gset dispatch_

-- Ranks 1-6 survive the code requirement and wait for the judge; 7-10 are hidden.
select pg_catalog.jsonb_agg(
  pg_catalog.jsonb_build_object(
    'providerRank', series.n,
    'providerPersonId', 'labels-' || series.n::text,
    'linkedinUrl', null,
    'firstName', 'Labelled',
    'lastName', 'Person ' || series.n::text,
    'fullName', 'Labelled Person ' || series.n::text,
    'headline', null,
    'currentTitle', null,
    'currentCompanyName', null,
    'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object(
      'schemaVersion', 4, 'fullName', 'Labelled Person ' || series.n::text),
    'contentChecksum', 'f' || pg_catalog.lpad(series.n::text, 63, '0'),
    'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
    'band', case when series.n <= 6 then 'match' else 'hidden' end,
    'checklistEvidence', '{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}'::jsonb
  ) || case when series.n <= 6
    then pg_catalog.jsonb_build_object('matchRank', series.n, 'matchScore', 60)
    else '{}'::jsonb end
  order by series.n
) as chunk_rows
from pg_catalog.generate_series(1, 10) as series(n)
\gset

select outcome, persisted_count
from private.persist_sourcing_run_chunk(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'chunk_rows'::jsonb) \gset chunk_
select is(
  :'chunk_outcome'::text || ':' || :'chunk_persisted_count'::integer,
  'persisted:10',
  'all ten rows persist'
);

select outcome
from private.settle_sourcing_run_page(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'claim_page_id'::uuid,
  'persisted', 100, 1500, 'cursor-1', 'more_available', 500, null,
  '[{"id":"employer-acme","passedCount":6},{"id":"payments-infra","passedCount":0}]'::jsonb
) \gset page_
select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 2) \gset stop_
select outcome, run_id
from private.complete_sourcing_run(
  :'request_job_id'::uuid, :'stop_claim_token'::uuid, 0, 0, null, :'stop_stop_reason'::text
) \gset completed_
select id as evaluation_job_id
from app.job_runs
where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'completed_run_id'::uuid
\gset eval_
select outcome from private.begin_sourcing_run_evaluation(:'eval_evaluation_job_id'::uuid) \gset begin_
select outcome, ai_run_id, claim_token, criteria_json
from private.begin_sourcing_judgement_batch(:'eval_evaluation_job_id'::uuid, 0) \gset batch_
select criterion.value ->> 'strategyCriterionId' as requirement_id
from pg_catalog.jsonb_array_elements(:'batch_criteria_json'::jsonb) as criterion(value)
where criterion.value ->> 'role' = 'requirement' \gset crit_
select criterion.value ->> 'strategyCriterionId' as preference_id
from pg_catalog.jsonb_array_elements(:'batch_criteria_json'::jsonb) as criterion(value)
where criterion.value ->> 'role' = 'preference' \gset crit_

select outcome, scored_count
from private.settle_sourcing_judgement_batch(
  :'eval_evaluation_job_id'::uuid, 0, :'batch_ai_run_id'::uuid, :'batch_claim_token'::uuid,
  (
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'resultId', result_row.id,
        'band', case when result_row.provider_rank <= 3 then 'match' else 'near_miss' end,
        'checklistEvidenceJson', '{"schemaVersion":3,"closeness":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":{"verdict":"met","explanation":"Owned the payments roadmap."}}]}'::jsonb,
        'score', 85,
        'tier', case when result_row.provider_rank <= 3 then 1 else 2 end,
        'assessments', pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'strategyCriterionId', :'crit_requirement_id', 'outcome', 'matched',
            'scoreContribution', 0, 'explanation', 'Requirement judged.'),
          pg_catalog.jsonb_build_object(
            'strategyCriterionId', :'crit_preference_id', 'outcome', 'partial',
            'scoreContribution', 50, 'explanation', 'Ambition judged.')))
      order by result_row.provider_rank)
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = :'completed_run_id'::uuid
      and result_row.eligibility = 'awaiting_judgement'
  ),
  '{"expectedCount":6,"validCount":6,"missingCount":0,"invalidCount":0,"reasons":{}}'::jsonb,
  null, false, 900, 400, 0
) \gset settle_
select outcome from private.finalize_sourcing_run_evaluation(:'eval_evaluation_job_id'::uuid) \gset finalize_

select is(
  :'settle_outcome'::text || ':' || :'settle_scored_count'::integer,
  'settled:6',
  'the judge verdicts settle, one admitted row each'
);
select is(:'finalize_outcome'::text, 'completed', 'the judged run completes');

reset role;
set local role provena_worker;

select runs_drawn, samples_drawn
from private.draw_sourcing_label_samples(10, 5, pg_catalog.now()) \gset draw_
select is(
  :'draw_runs_drawn'::integer || ':' || :'draw_samples_drawn'::integer,
  '1:10',
  'the draw takes four hidden, three near-miss and three match samples'
);

reset role;
set local role provena_migrator;

select pg_catalog.jsonb_build_array(
  pg_catalog.jsonb_build_object('strategyCriterionId', :'crit_preference_id'::text, 'verdict', 'met'),
  pg_catalog.jsonb_build_object('strategyCriterionId', :'crit_requirement_id'::text, 'verdict', 'not_enough_evidence')
)::text as both_verdicts,
pg_catalog.jsonb_build_array(
  pg_catalog.jsonb_build_object('strategyCriterionId', :'crit_preference_id'::text, 'verdict', 'met')
)::text as one_verdict,
pg_catalog.jsonb_build_array(
  pg_catalog.jsonb_build_object('strategyCriterionId', :'crit_preference_id'::text, 'verdict', 'met'),
  pg_catalog.jsonb_build_object('strategyCriterionId', :'crit_requirement_id'::text, 'verdict', 'met'),
  pg_catalog.jsonb_build_object('strategyCriterionId', '00000000-0000-4000-8000-0000000197ff', 'verdict', 'met')
)::text as extra_verdicts,
pg_catalog.jsonb_build_array(
  pg_catalog.jsonb_build_object('strategyCriterionId', :'crit_preference_id'::text, 'verdict', 'met'),
  pg_catalog.jsonb_build_object('strategyCriterionId', :'crit_preference_id'::text, 'verdict', 'not')
)::text as duplicate_verdicts,
pg_catalog.jsonb_build_array(
  pg_catalog.jsonb_build_object('strategyCriterionId', :'crit_preference_id'::text, 'verdict', 'maybe'),
  pg_catalog.jsonb_build_object('strategyCriterionId', :'crit_requirement_id'::text, 'verdict', 'met')
)::text as bad_verdicts
\gset

select sample.id as label_id, sample.profile_snapshot_id as label_snapshot_id,
  sample.person_id as label_person_id, sample.strategy_version_id as sample_version_id
from app.sourcing_label_samples as sample
where sample.sample_kind = 'hidden_random'
order by sample.id
limit 1 \gset
select sample.id as refuse_id
from app.sourcing_label_samples as sample
where sample.sample_kind = 'near_miss_random'
order by sample.id
limit 1 \gset
select sample.id as suppress_id, sample.person_id as suppress_person_id
from app.sourcing_label_samples as sample
where sample.sample_kind = 'match_undecided'
order by sample.id
limit 1 \gset
select sample.id as redact_id, sample.profile_snapshot_id as redact_snapshot_id
from app.sourcing_label_samples as sample
where sample.sample_kind = 'hidden_random' and sample.id <> :'label_id'::uuid
order by sample.id
limit 1 \gset

select
  (select pg_catalog.count(*) from app.candidacies) as candidacies,
  (select pg_catalog.count(*) from app.candidate_state_events) as state_events,
  (select pg_catalog.count(*) from app.review_actions) as review_actions,
  (select pg_catalog.string_agg(
     result_row.id::text || ':' || result_row.eligibility || ':' || result_row.review_disposition,
     ',' order by result_row.id)
   from app.sourcing_run_results as result_row) as results
\gset before_

-- ---------------------------------------------------------------------------
-- The queue door
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 5)
    where sample_json is not null
  ),
  5,
  'the queue lists five of the ten samples'
);
select is(
  (
    select pg_catalog.jsonb_build_object(
      'sampleCount', queue_json -> 'sampleCount',
      'labelledByYouCount', queue_json -> 'labelledByYouCount',
      'expiredCount', queue_json -> 'expiredCount',
      'suppressedCount', queue_json -> 'suppressedCount',
      'remainingCount', queue_json -> 'remainingCount',
      'labellable', queue_json -> 'labellable',
      'roleActive', queue_json -> 'roleActive',
      'roleBrainApproved', queue_json -> 'roleBrainApproved')
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 5)
    where queue_json is not null
  ),
  '{"sampleCount":10,"labelledByYouCount":0,"expiredCount":0,"suppressedCount":0,"remainingCount":10,"labellable":true,"roleActive":true,"roleBrainApproved":true}'::jsonb,
  'the queue counts every sample as left to label'
);
select is(
  (
    select pg_catalog.array_agg(listed.name order by listed.name collate pg_catalog."C")
    from (
      select pg_catalog.jsonb_object_keys(sample_json) as name
      from private.load_sourcing_label_queue(
        '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
        '00000000-0000-4000-8000-000000019731', null, 1)
      where sample_json is not null
    ) as listed
  ),
  array['criteria', 'drawnAt', 'fullName', 'headline', 'linkedinUrl', 'profile',
    'profileSchemaVersion', 'profileSnapshotId', 'runNumber', 'sampleId',
    'sourcingRunId', 'strategyVersionId'],
  'a sample carries the profile and the criteria and no band, kind, rank, evidence or verdict'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 5) as queue
    where queue.queue_json is not null and queue.queue_json ? 'band'
  ),
  0,
  'the counts row carries no band'
);
select is(
  (
    select pg_catalog.jsonb_array_length(sample_json -> 'criteria')
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 1)
    where sample_json is not null
  ),
  2,
  'a sample lists the two judgement criteria of its version'
);
select is(
  (
    select pg_catalog.array_agg(criterion.value ->> 'strategyCriterionId' order by criterion.value ->> 'role')
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 1) as queue
    cross join lateral pg_catalog.jsonb_array_elements(queue.sample_json -> 'criteria') as criterion(value)
    where queue.sample_json is not null
  ),
  array[:'crit_preference_id', :'crit_requirement_id'],
  'the criteria are the strategy criteria of the sample''s version, preference first'
);
select is(
  (
    select queue.sample_json -> 'criteria' -> 0 ->> 'text'
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 1) as queue
    where queue.sample_json is not null
  ),
  'Seems ambitious',
  'a criterion carries its text'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', :'completed_run_id'::uuid, 25)
    where sample_json is not null
  ),
  10,
  'the queue narrows to the run and lists all ten with a limit of 25'
);
select is(
  (
    select outcome
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', pg_catalog.gen_random_uuid(), 5)
    limit 1
  ),
  'run_not_found', 'a run that is not the Role''s is refused');
select is(
  (select outcome from private.load_sourcing_label_queue(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', null, 0) limit 1),
  'invalid_request', 'a limit of zero is refused');
select is(
  (select outcome from private.load_sourcing_label_queue(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', null, 26) limit 1),
  'invalid_request', 'a limit over 25 is refused');
select is(
  (select outcome from private.load_sourcing_label_queue(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019702',
    '00000000-0000-4000-8000-000000019731', null, 5) limit 1),
  'actor_forbidden', 'a Member and auth user that do not pair are refused');
select is(
  (select outcome from private.load_sourcing_label_queue(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    pg_catalog.gen_random_uuid(), null, 5) limit 1),
  'role_not_found', 'a Role that does not exist is refused');
select throws_ok(
  'select * from app.sourcing_sample_labels',
  '42501', null, 'the web runtime cannot read the labels table directly');

reset role;
set local role provena_migrator;

select pg_catalog.array_agg((queue.sample_json ->> 'sampleId')::uuid) as listed_ids
from private.load_sourcing_label_queue(
  '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
  '00000000-0000-4000-8000-000000019731', null, 5) as queue
where queue.sample_json is not null \gset

select is(
  (
    select pg_catalog.count(distinct sample.sample_kind)::integer >= 2
    from app.sourcing_label_samples as sample
    where sample.id = any (:'listed_ids'::uuid[])
  ),
  true,
  'the first five samples interleave more than one kind'
);

-- ---------------------------------------------------------------------------
-- The label door
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select outcome, label_count, sample_labelled_at, was_replayed
from private.label_sourcing_sample(
  '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
  '00000000-0000-4000-8000-000000019731', :'label_id'::uuid, :'sample_version_id'::uuid,
  :'both_verdicts'::jsonb, true, '  Strong fit for the Role.  ',
  '00000000-0000-4000-8000-0000000197a1', '00000000-0000-4000-8000-0000000197b1'
) \gset l1_

select is(:'l1_outcome'::text, 'labelled', 'a complete label is stored');
select is(:'l1_label_count'::integer, 3, 'two criterion rows and one overall row are stored');
select is(:'l1_was_replayed'::boolean, false, 'the first call is not a replay');

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_sample_labels as label
    where label.sample_id = :'label_id'::uuid
      and label.actor_member_id = '00000000-0000-4000-8000-000000019711'
      and label.strategy_criterion_id is not null
      and label.overall_would_approve is null and label.note is null
  ),
  2,
  'the criterion rows hold a verdict and nothing else'
);
select is(
  (
    select pg_catalog.jsonb_build_object(
      'verdict', label.verdict, 'wouldApprove', label.overall_would_approve, 'note', label.note)
    from app.sourcing_sample_labels as label
    where label.sample_id = :'label_id'::uuid
      and label.actor_member_id = '00000000-0000-4000-8000-000000019711'
      and label.strategy_criterion_id is null
  ),
  '{"verdict":null,"wouldApprove":true,"note":"Strong fit for the Role."}'::jsonb,
  'the overall row holds the answer and the trimmed note'
);
select is(
  (
    select pg_catalog.array_agg(label.verdict order by label.verdict)
    from app.sourcing_sample_labels as label
    where label.sample_id = :'label_id'::uuid and label.strategy_criterion_id is not null
  ),
  array['met', 'not_enough_evidence'],
  'each criterion keeps the verdict the Member picked'
);
select is(
  (
    select sample.labelled_at is not null
      and sample.labelled_at = :'l1_sample_labelled_at'::timestamptz
      and sample.retain_until = sample.labelled_at + interval '30 days'
    from app.sourcing_label_samples as sample where sample.id = :'label_id'::uuid
  ),
  true,
  'labelled_at is set and the guard trigger shortens retain_until to 30 days after it'
);
select is(
  (
    select pg_catalog.jsonb_build_object(
      'resource', audit.resource_type,
      'hasNote', audit.after_json ? 'note',
      'firstLabel', audit.after_json -> 'firstLabel',
      'labelCount', audit.after_json -> 'labelCount',
      'overall', audit.after_json -> 'overallWouldApprove')
    from app.audit_events as audit
    where audit.action = 'sourcing.sample_labelled' and audit.resource_id = :'label_id'::uuid
  ),
  '{"resource":"sourcing_label_sample","hasNote":false,"firstLabel":true,"labelCount":3,"overall":true}'::jsonb,
  'one audit event records the label without its note'
);
select is(
  (
    select record.status
    from app.idempotency_records as record
    where record.scope = 'sourcing_sample_label:' || :'label_id' || ':00000000-0000-4000-8000-000000019711'
      and record.idempotency_key = '00000000-0000-4000-8000-0000000197a1'
  ),
  'completed',
  'the request key is stored as completed'
);
select is(
  (
    select (select pg_catalog.count(*) from app.candidacies) = :'before_candidacies'::bigint
      and (select pg_catalog.count(*) from app.candidate_state_events) = :'before_state_events'::bigint
      and (select pg_catalog.count(*) from app.review_actions) = :'before_review_actions'::bigint
  ),
  true,
  'a label creates no Candidacy, state event or review action'
);
select is(
  (
    select pg_catalog.string_agg(
      result_row.id::text || ':' || result_row.eligibility || ':' || result_row.review_disposition,
      ',' order by result_row.id)
    from app.sourcing_run_results as result_row
  ),
  :'before_results',
  'a label changes no result''s eligibility or disposition'
);

reset role;
set local role provena_web;

select outcome, label_count, sample_labelled_at, was_replayed
from private.label_sourcing_sample(
  '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
  '00000000-0000-4000-8000-000000019731', :'label_id'::uuid, :'sample_version_id'::uuid,
  :'both_verdicts'::jsonb, true, '  Strong fit for the Role.  ',
  '00000000-0000-4000-8000-0000000197a1', '00000000-0000-4000-8000-0000000197b2'
) \gset l2_
select is(
  :'l2_outcome'::text || ':' || :'l2_label_count'::integer || ':' || :'l2_was_replayed'::boolean
    || ':' || (:'l2_sample_labelled_at'::timestamptz = :'l1_sample_labelled_at'::timestamptz)::text,
  'labelled:3:true:true',
  'the same request replays the stored receipt'
);
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'label_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, false, null,
    '00000000-0000-4000-8000-0000000197a1', '00000000-0000-4000-8000-0000000197b3')),
  'idempotency_conflict', 'the same request key with other answers conflicts');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'label_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197a2', '00000000-0000-4000-8000-0000000197b4')),
  'already_labelled', 'a second label from the same Member is refused');

-- A second Member labels the same sample independently.
select outcome, label_count, sample_labelled_at
from private.label_sourcing_sample(
  '00000000-0000-4000-8000-000000019712', '00000000-0000-4000-8000-000000019702',
  '00000000-0000-4000-8000-000000019731', :'label_id'::uuid, :'sample_version_id'::uuid,
  :'both_verdicts'::jsonb, false, null,
  '00000000-0000-4000-8000-0000000197a3', '00000000-0000-4000-8000-0000000197b5'
) \gset l3_
select is(
  :'l3_outcome'::text || ':' || :'l3_label_count'::integer,
  'labelled:3',
  'a second Member can label the same sample'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'rows', pg_catalog.count(*),
      'actors', pg_catalog.count(distinct label.actor_member_id))
    from app.sourcing_sample_labels as label where label.sample_id = :'label_id'::uuid
  ),
  '{"rows":6,"actors":2}'::jsonb,
  'each Member has an independent set of three rows'
);
select is(
  (
    select sample.labelled_at = :'l1_sample_labelled_at'::timestamptz
    from app.sourcing_label_samples as sample where sample.id = :'label_id'::uuid
  ),
  true,
  'the first label owns labelled_at'
);
select is(
  (
    select audit.after_json -> 'firstLabel'
    from app.audit_events as audit
    where audit.action = 'sourcing.sample_labelled' and audit.resource_id = :'label_id'::uuid
      and audit.member_id = '00000000-0000-4000-8000-000000019712'
  ),
  'false'::jsonb,
  'the second audit event says it was not the first label'
);

reset role;
set local role provena_web;

select is(
  (
    select queue_json -> 'labelledByYouCount'
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 5)
    where queue_json is not null
  ),
  '1'::jsonb,
  'the queue counts the Member''s own label'
);
select is(
  (
    select queue_json -> 'remainingCount'
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 5)
    where queue_json is not null
  ),
  '9'::jsonb,
  'the queue has nine left'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 25)
    where sample_json ->> 'sampleId' = :'label_id'
  ),
  0,
  'a labelled sample is no longer listed for the Member who labelled it'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019712', '00000000-0000-4000-8000-000000019702',
      '00000000-0000-4000-8000-000000019731', null, 25)
    where sample_json ->> 'sampleId' = :'label_id'
  ),
  0,
  'nor for the second Member, who labelled it too'
);

-- ---------------------------------------------------------------------------
-- Refusals store nothing
-- ---------------------------------------------------------------------------

select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'one_verdict'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197a4', '00000000-0000-4000-8000-0000000197b6')),
  'criteria_mismatch', 'a missing criterion is refused');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'extra_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197a5', '00000000-0000-4000-8000-0000000197b7')),
  'criteria_mismatch', 'an extra criterion is refused');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    '[]'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197a6', '00000000-0000-4000-8000-0000000197b8')),
  'criteria_mismatch', 'an overall-only label is refused for a version with criteria');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'duplicate_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197a7', '00000000-0000-4000-8000-0000000197b9')),
  'invalid_request', 'one criterion given two verdicts is refused');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'bad_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197a8', '00000000-0000-4000-8000-0000000197ba')),
  'invalid_request', 'a verdict outside the judge vocabulary is refused');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, true, pg_catalog.repeat('x', 2001),
    '00000000-0000-4000-8000-0000000197a9', '00000000-0000-4000-8000-0000000197bb')),
  'invalid_request', 'a note over 2000 characters is refused');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, null, null,
    '00000000-0000-4000-8000-0000000197aa', '00000000-0000-4000-8000-0000000197bc')),
  'invalid_request', 'a missing overall answer is refused');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, pg_catalog.gen_random_uuid(),
    :'both_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197ab', '00000000-0000-4000-8000-0000000197bd')),
  'sample_not_found', 'a strategy version other than the sample''s is refused');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', pg_catalog.gen_random_uuid(), :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197ac', '00000000-0000-4000-8000-0000000197be')),
  'sample_not_found', 'a sample that does not exist is refused');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019702',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197ad', '00000000-0000-4000-8000-0000000197bf')),
  'actor_forbidden', 'a Member and auth user that do not pair are refused');
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    pg_catalog.gen_random_uuid(), :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197ae', '00000000-0000-4000-8000-0000000197c0')),
  'role_not_found', 'a Role that does not exist is refused');

-- The Role must be active with an approved Role Brain.
reset role;
set local role provena_migrator;
update app.roles set status = 'paused'::app.role_status
where id = '00000000-0000-4000-8000-000000019731';
reset role;
set local role provena_web;
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197af', '00000000-0000-4000-8000-0000000197c1')),
  'role_inactive', 'an inactive Role refuses a label');
select is(
  (
    select pg_catalog.jsonb_build_object(
      'labellable', queue_json -> 'labellable', 'roleActive', queue_json -> 'roleActive',
      'samples', (select pg_catalog.count(*) from private.load_sourcing_label_queue(
        '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
        '00000000-0000-4000-8000-000000019731', null, 5) as listed where listed.sample_json is not null))
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 5)
    where queue_json is not null
  ),
  '{"labellable":false,"roleActive":false,"samples":0}'::jsonb,
  'an inactive Role lists no sample'
);
reset role;
set local role provena_migrator;
update app.roles set status = 'active'::app.role_status
where id = '00000000-0000-4000-8000-000000019731';
update app.role_brains set latest_approved_version_id = null
where id = '00000000-0000-4000-8000-000000019741';
reset role;
set local role provena_web;
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197b0', '00000000-0000-4000-8000-0000000197c2')),
  'role_brain_not_approved', 'an unapproved Role Brain refuses a label');
select is(
  (
    select queue_json -> 'roleBrainApproved'
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 5)
    where queue_json is not null
  ),
  'false'::jsonb,
  'an unapproved Role Brain is reported by the queue'
);
reset role;
set local role provena_migrator;
update app.role_brains
set latest_approved_version_id = '00000000-0000-4000-8000-000000019751'
where id = '00000000-0000-4000-8000-000000019741';
update app.companies
set status = 'archived'::app.company_status, archived_at = pg_catalog.now()
where id = '00000000-0000-4000-8000-000000019721';
reset role;
set local role provena_web;
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'refuse_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197c3', '00000000-0000-4000-8000-0000000197c4')),
  'role_not_found', 'an inactive Company refuses a label');
select is(
  (select outcome from private.load_sourcing_label_queue(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', null, 5) limit 1),
  'role_not_found', 'an inactive Company refuses the queue');
reset role;
set local role provena_migrator;
update app.companies
set status = 'active'::app.company_status, archived_at = null
where id = '00000000-0000-4000-8000-000000019721';

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_sample_labels as label where label.sample_id = :'refuse_id'::uuid
  ),
  0,
  'every refusal left the sample without a label'
);
select is(
  (
    select sample.labelled_at is null
    from app.sourcing_label_samples as sample where sample.id = :'refuse_id'::uuid
  ),
  true,
  'every refusal left the sample unlabelled'
);

-- ---------------------------------------------------------------------------
-- Suppression fails closed
-- ---------------------------------------------------------------------------

insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, created_by_actor_kind, created_by_member_id
) values (
  '00000000-0000-4000-8000-0000000197d1', '00000000-0000-4000-8000-000000019721',
  :'suppress_person_id'::uuid, 'client_dnc', 'client_list', 'member'::app.actor_kind,
  '00000000-0000-4000-8000-000000019711'
);

reset role;
set local role provena_web;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'suppressed', queue_json -> 'suppressedCount', 'remaining', queue_json -> 'remainingCount')
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 5)
    where queue_json is not null
  ),
  '{"suppressed":1,"remaining":8}'::jsonb,
  'a suppressed person is counted apart and no longer left to label'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 25)
    where sample_json ->> 'sampleId' = :'suppress_id'
  ),
  0,
  'a suppressed person''s sample is not listed'
);
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'suppress_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197c5', '00000000-0000-4000-8000-0000000197c6')),
  'suppressed', 'a suppressed person''s sample is refused');

reset role;
set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer from app.sourcing_sample_labels as label
   where label.sample_id = :'suppress_id'::uuid),
  0,
  'the suppressed person''s sample was left without a label'
);

update app.company_suppressions
set is_active = false, revoked_at = pg_catalog.now(),
  revoked_by_member_id = '00000000-0000-4000-8000-000000019711'
where id = '00000000-0000-4000-8000-0000000197d1';

reset role;
set local role provena_web;

select is(
  (
    select queue_json -> 'suppressedCount'
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 5)
    where queue_json is not null
  ),
  '0'::jsonb,
  'a revoked suppression returns the sample to the queue'
);

-- ---------------------------------------------------------------------------
-- A redacted snapshot is an empty slot, not an error
-- ---------------------------------------------------------------------------

reset role;
set local role provena_migrator;

update app.person_profile_snapshots
set profile_json = '{"redacted":true}'::jsonb, profile_redacted_at = pg_catalog.now()
where id = :'redact_snapshot_id'::uuid;

reset role;
set local role provena_web;

select is(
  (
    select pg_catalog.jsonb_build_object(
      'expired', queue_json -> 'expiredCount', 'remaining', queue_json -> 'remainingCount',
      'outcome', outcome)
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 5)
    where queue_json is not null
  ),
  '{"expired":1,"remaining":8,"outcome":"loaded"}'::jsonb,
  'a redacted snapshot is counted as expired and the queue still loads'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_label_queue(
      '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
      '00000000-0000-4000-8000-000000019731', null, 25)
    where sample_json ->> 'sampleId' = :'redact_id'
  ),
  0,
  'a redacted sample is not listed'
);
select is(
  (select outcome from private.label_sourcing_sample(
    '00000000-0000-4000-8000-000000019711', '00000000-0000-4000-8000-000000019701',
    '00000000-0000-4000-8000-000000019731', :'redact_id'::uuid, :'sample_version_id'::uuid,
    :'both_verdicts'::jsonb, true, null,
    '00000000-0000-4000-8000-0000000197c7', '00000000-0000-4000-8000-0000000197c8')),
  'profile_redacted', 'a redacted sample is refused');

-- ---------------------------------------------------------------------------
-- Labels are immutable
-- ---------------------------------------------------------------------------

reset role;
set local role provena_migrator;

select throws_ok(
  pg_catalog.format(
    $sql$update app.sourcing_sample_labels set verdict = 'not' where sample_id = %L::uuid and verdict = 'met'$sql$,
    :'label_id'),
  '55000', 'immutable product history rows cannot be updated or deleted',
  'a label cannot be changed');
select throws_ok(
  pg_catalog.format(
    $sql$delete from app.sourcing_sample_labels where sample_id = %L::uuid$sql$, :'label_id'),
  '55000', 'immutable product history rows cannot be updated or deleted',
  'a label cannot be deleted');
select throws_ok(
  pg_catalog.format(
    $sql$insert into app.sourcing_sample_labels (sample_id, strategy_version_id, strategy_criterion_id, verdict, actor_member_id, occurred_at)
      values (%L::uuid, %L::uuid, %L::uuid, 'met', '00000000-0000-4000-8000-000000019711', pg_catalog.now())$sql$,
    :'label_id', :'sample_version_id', :'crit_preference_id'),
  '23505', null,
  'a Member cannot hold two verdicts on one criterion of one sample');
select throws_ok(
  pg_catalog.format(
    $sql$insert into app.sourcing_sample_labels (sample_id, strategy_version_id, overall_would_approve, actor_member_id, occurred_at)
      values (%L::uuid, %L::uuid, true, '00000000-0000-4000-8000-000000019711', pg_catalog.now())$sql$,
    :'label_id', :'sample_version_id'),
  '23505', null,
  'a Member cannot hold two overall answers on one sample');
select throws_ok(
  pg_catalog.format(
    $sql$insert into app.sourcing_sample_labels (sample_id, strategy_version_id, strategy_criterion_id, verdict, overall_would_approve, actor_member_id, occurred_at)
      values (%L::uuid, %L::uuid, %L::uuid, 'met', true, '00000000-0000-4000-8000-000000019712', pg_catalog.now())$sql$,
    :'refuse_id', :'sample_version_id', :'crit_preference_id'),
  '23514', null,
  'a criterion row cannot carry the overall answer');
select throws_ok(
  pg_catalog.format(
    $sql$insert into app.sourcing_sample_labels (sample_id, strategy_version_id, strategy_criterion_id, verdict, actor_member_id, occurred_at)
      values (%L::uuid, %L::uuid, %L::uuid, 'met', '00000000-0000-4000-8000-000000019712', pg_catalog.now())$sql$,
    :'refuse_id', pg_catalog.gen_random_uuid(), :'crit_preference_id'),
  '23503', null,
  'a label must carry the strategy version of its sample');

select * from finish();
rollback;
