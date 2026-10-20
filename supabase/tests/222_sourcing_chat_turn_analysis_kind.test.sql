-- PRO-467: the analysis kind of sourcing chat turn. The revision and its
-- grants, the kind column and its checks, the request door's analysis rules
-- and refusals, the claim's kind and stored base estimate, the completion
-- guards, and the invariant that an analysis never changes the strategy: no
-- version, no lock bump, no approval change.
begin;

select plan(61);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

-- ---------------------------------------------------------------------------
-- Revision, grants and structure
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261020073701'
      and revision.minimum_runtime_revision = '20261020073701'
      and revision.release_sha is null
  ),
  'the analysis kind revision pins the runtime floor to itself'
);

select has_function(
  'private', 'request_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'uuid', 'uuid', 'jsonb', 'uuid', 'text'],
  'the turn door takes a kind'
);

select has_function(
  'private', 'request_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'uuid', 'uuid', 'jsonb', 'uuid'],
  'the nine-argument signature stays as a wrapper'
);

select function_privs_are(
  'private', 'request_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'uuid', 'uuid', 'jsonb', 'uuid', 'text'],
  'provena_web', array['EXECUTE'],
  'the web runtime can request a turn of a given kind'
);

select function_privs_are(
  'private', 'request_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'uuid', 'uuid', 'jsonb', 'uuid', 'text'],
  'provena_worker', array[]::text[],
  'the worker runtime cannot request a turn'
);

select function_privs_are(
  'private', 'request_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'uuid', 'uuid', 'jsonb', 'uuid', 'text'],
  'authenticated', array[]::text[],
  'the browser role cannot request a turn'
);

select function_privs_are(
  'private', 'request_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'uuid', 'uuid', 'jsonb', 'uuid', 'text'],
  'anon', array[]::text[],
  'the anonymous role cannot request a turn'
);

select function_privs_are(
  'private', 'request_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'uuid', 'uuid', 'jsonb', 'uuid'],
  'provena_web', array['EXECUTE'],
  'the web runtime still holds the nine-argument wrapper'
);

select function_privs_are(
  'private', 'claim_sourcing_chat_turn', array['uuid'],
  'provena_worker', array['EXECUTE'],
  'the worker runtime still claims a turn after the door was recreated'
);

select function_privs_are(
  'private', 'claim_sourcing_chat_turn', array['uuid'],
  'provena_web', array[]::text[],
  'the web runtime cannot claim a turn'
);

select function_privs_are(
  'private', 'claim_sourcing_chat_turn', array['uuid'],
  'anon', array[]::text[],
  'the anonymous role cannot claim a turn'
);

select col_not_null('app', 'sourcing_chat_turns', 'kind', 'a turn always has a kind');
select col_default_is('app', 'sourcing_chat_turns', 'kind', 'message', 'a turn is a message unless it says otherwise');

-- ---------------------------------------------------------------------------
-- Fixtures: one Role with an approved Role Brain, a thread whose current
-- version is approved, a blank thread, and an archived thread
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000022101');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000022111',
  '00000000-0000-4000-8000-000000022101',
  'analysis-kind-fixture@example.test',
  'Analysis Kind CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000022121',
  'Analysis Kind Fixture',
  'analysis-kind-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000022111'
);

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000022131',
  '00000000-0000-4000-8000-000000022121',
  'Head of Growth',
  'active',
  'America/New_York',
  '00000000-0000-4000-8000-000000022111'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000022141',
  '00000000-0000-4000-8000-000000022131'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000022151',
  '00000000-0000-4000-8000-000000022141',
  1, 'human_edit'::app.brain_version_source, 1,
  'analysis-kind-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000022111'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000022151',
  latest_approved_version_id = '00000000-0000-4000-8000-000000022151'
where id = '00000000-0000-4000-8000-000000022141';

insert into app.strategies (id, role_id, thread_number)
values
  ('00000000-0000-4000-8000-000000022161', '00000000-0000-4000-8000-000000022131', 1),
  ('00000000-0000-4000-8000-000000022162', '00000000-0000-4000-8000-000000022131', 2),
  ('00000000-0000-4000-8000-000000022163', '00000000-0000-4000-8000-000000022131', 3);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000022171',
  '00000000-0000-4000-8000-000000022161', 1,
  'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000022151',
  '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Title includes Growth', 'No preferences yet', 'Synthetic analysis fixture.',
  '00000000-0000-4000-8000-000000022111'
);

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000022171',
  latest_approved_version_id = '00000000-0000-4000-8000-000000022171'
where id = '00000000-0000-4000-8000-000000022161';

insert into app.strategy_approvals (id, strategy_version_id, approved_by_member_id, approved_at)
values (
  '00000000-0000-4000-8000-000000022172',
  '00000000-0000-4000-8000-000000022171',
  '00000000-0000-4000-8000-000000022111',
  pg_catalog.transaction_timestamp()
);

update app.strategies
set archived_at = pg_catalog.transaction_timestamp(),
  archived_by_member_id = '00000000-0000-4000-8000-000000022111'
where id = '00000000-0000-4000-8000-000000022163';

create temporary table strategy_before on commit drop as
select strategy_row.lock_version, strategy_row.current_version_id,
  strategy_row.latest_approved_version_id, strategy_row.title,
  (select pg_catalog.count(*) from app.strategy_versions as version_row
    where version_row.strategy_id = strategy_row.id) as version_count
from app.strategies as strategy_row
where strategy_row.id = '00000000-0000-4000-8000-000000022161';

reset role;

-- ---------------------------------------------------------------------------
-- The table's own checks
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.sourcing_chat_turns'::pg_catalog.regclass
      and constraint_row.conname = 'sourcing_chat_turns_kind_check'
  ),
  'the kind check is named'
);

-- ---------------------------------------------------------------------------
-- The request door, as the web runtime
-- ---------------------------------------------------------------------------

set local role provena_web;

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      '',
      'analysis-kind-first',
      '00000000-0000-4000-8000-0000000221f1',
      null, null,
      '00000000-0000-4000-8000-000000022161',
      'analysis'
    )
  ),
  'created',
  'an analysis of a thread with a current version is accepted'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      null,
      'analysis-kind-first',
      '00000000-0000-4000-8000-0000000221f1',
      null, null,
      '00000000-0000-4000-8000-000000022161',
      'analysis'
    )
  ),
  'replayed',
  'the same analysis request replays instead of queueing a second turn'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      'Find growth people',
      'analysis-kind-first',
      '00000000-0000-4000-8000-0000000221f1',
      null, null,
      '00000000-0000-4000-8000-000000022161',
      'message'
    )
  ),
  'idempotency_conflict',
  'a message cannot reuse an analysis idempotency key'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      null,
      'analysis-kind-second',
      '00000000-0000-4000-8000-0000000221f2',
      null, null,
      '00000000-0000-4000-8000-000000022161',
      'analysis'
    )
  ),
  'turn_in_flight',
  'a second analysis is refused while the first is in flight'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      'Find growth people',
      'analysis-kind-message-while-running',
      '00000000-0000-4000-8000-0000000221f3',
      null, null,
      '00000000-0000-4000-8000-000000022161',
      'message'
    )
  ),
  'turn_in_flight',
  'a message is refused while an analysis is in flight'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      null,
      'analysis-kind-blank-thread',
      '00000000-0000-4000-8000-0000000221f4',
      null, null,
      '00000000-0000-4000-8000-000000022162',
      'analysis'
    )
  ),
  'strategy_empty',
  'a thread with no version has nothing to analyze'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      null,
      'analysis-kind-archived',
      '00000000-0000-4000-8000-0000000221f5',
      null, null,
      '00000000-0000-4000-8000-000000022163',
      'analysis'
    )
  ),
  'thread_archived',
  'an archived thread cannot be analyzed'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      'Please be thorough',
      'analysis-kind-with-words',
      '00000000-0000-4000-8000-0000000221f6',
      null, null,
      '00000000-0000-4000-8000-000000022161',
      'analysis'
    )
  ),
  'invalid_request',
  'an analysis carries no words of the Member''s'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      null,
      'analysis-kind-with-answers',
      '00000000-0000-4000-8000-0000000221f7',
      '00000000-0000-4000-8000-000000022199',
      '[{"questionId":"q","optionId":"o"}]'::jsonb,
      '00000000-0000-4000-8000-000000022161',
      'analysis'
    )
  ),
  'invalid_request',
  'an analysis cannot answer a question bundle'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      'Find growth people',
      'analysis-kind-unknown',
      '00000000-0000-4000-8000-0000000221f8',
      null, null,
      '00000000-0000-4000-8000-000000022161',
      'summary'
    )
  ),
  'invalid_request',
  'an unknown kind is refused'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      'Find growth people',
      'analysis-kind-null',
      '00000000-0000-4000-8000-0000000221f9',
      null, null,
      '00000000-0000-4000-8000-000000022161',
      null
    )
  ),
  'invalid_request',
  'a missing kind is refused'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022199',
      '00000000-0000-4000-8000-000000022131',
      null,
      'analysis-kind-forbidden',
      '00000000-0000-4000-8000-0000000221fa',
      null, null,
      '00000000-0000-4000-8000-000000022161',
      'analysis'
    )
  ),
  'actor_forbidden',
  'the active Member pair is checked first'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      '',
      'analysis-kind-wrapper-blank',
      '00000000-0000-4000-8000-0000000221fb',
      null, null,
      '00000000-0000-4000-8000-000000022161'
    )
  ),
  'invalid_request',
  'the nine-argument wrapper requests a message, which needs words'
);

reset role;
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- What the accepted analysis stored
-- ---------------------------------------------------------------------------

create temporary table analysis_turn on commit drop as
select turn_row.id as turn_id, turn_row.job_run_id, turn_row.ai_run_id,
  turn_row.kind, turn_row.member_message, turn_row.base_version_id,
  turn_row.answers_json, turn_row.status
from app.sourcing_chat_turns as turn_row
join app.ai_runs as ai_row on ai_row.id = turn_row.ai_run_id
where ai_row.idempotency_key = 'analysis-kind-first';

select is(
  (select pg_catalog.count(*)::integer from app.sourcing_chat_turns
    where strategy_id = '00000000-0000-4000-8000-000000022161'),
  1,
  'only the first analysis created a turn'
);

select is((select kind from analysis_turn), 'analysis', 'the turn is stored as an analysis');

select is(
  (select member_message from analysis_turn),
  'Analyze the current sourcing strategy.',
  'the stored message is the fixed server-authored sentence'
);

select is(
  (select base_version_id from analysis_turn),
  '00000000-0000-4000-8000-000000022171'::uuid,
  'the analysis pins the thread''s current version as its base'
);

select is(
  (select input_manifest_json ->> 'turnKind'
    from app.ai_runs where id = (select ai_run_id from analysis_turn)),
  'analysis',
  'the AI run records the kind of turn'
);

select is(
  (select title from app.strategies where id = '00000000-0000-4000-8000-000000022161'),
  (select title from strategy_before),
  'an analysis never names the thread'
);

select is(
  (select after_json ->> 'kind' from app.audit_events
    where action = 'sourcing.chat_turn_requested'
      and resource_id = (select turn_id from analysis_turn)),
  'analysis',
  'the audit event records the kind and not the words'
);

select is(
  (select payload_json - 'outboxEventId' - 'correlationId' - 'recordId'
          - 'companyId' - 'roleId'
    from app.outbox_events where aggregate_id = (select turn_id from analysis_turn)),
  '{"schemaVersion":1,"causationId":null,"candidacyId":null}'::jsonb,
  'the outbox event carries identifiers only'
);

-- ---------------------------------------------------------------------------
-- The nine-argument wrapper still requests a message
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      'Find growth marketers for a Series B company',
      'analysis-kind-wrapper-message',
      '00000000-0000-4000-8000-0000000221fc',
      null, null,
      '00000000-0000-4000-8000-000000022162'
    )
  ),
  'created',
  'the nine-argument wrapper still creates a message turn'
);

reset role;
set local role provena_migrator;

select is(
  (select turn_row.kind || ':' || coalesce(strategy_row.title, 'none')
    from app.sourcing_chat_turns as turn_row
    join app.strategies as strategy_row on strategy_row.id = turn_row.strategy_id
    where strategy_row.id = '00000000-0000-4000-8000-000000022162'),
  'message:Find growth marketers for a Series B company',
  'a message turn is a message and names its blank thread'
);

-- ---------------------------------------------------------------------------
-- The role brain gate holds for an analysis
-- ---------------------------------------------------------------------------

update app.role_brains
set latest_approved_version_id = null
where id = '00000000-0000-4000-8000-000000022141';

reset role;
set local role provena_web;
select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      null,
      'analysis-kind-brain',
      '00000000-0000-4000-8000-0000000221fd',
      null, null,
      '00000000-0000-4000-8000-000000022161',
      'analysis'
    )
  ),
  'role_brain_not_approved',
  'an analysis needs an approved Role Brain'
);
reset role;
set local role provena_migrator;

update app.role_brains
set latest_approved_version_id = '00000000-0000-4000-8000-000000022151'
where id = '00000000-0000-4000-8000-000000022141';

-- ---------------------------------------------------------------------------
-- The claim (run as the doors' owner, which also holds the worker's doors)
-- ---------------------------------------------------------------------------

create temporary table analysis_claim on commit drop as
select claimed.*
from analysis_turn as created
cross join lateral private.claim_sourcing_chat_turn(created.job_run_id) as claimed;

select is(
  (select claimed.turn_kind from analysis_claim as claimed limit 1),
  'analysis',
  'the claim names the kind of turn'
);

select is(
  (select claimed.base_version_estimated from analysis_claim as claimed limit 1),
  false,
  'an unestimated base reads as unestimated'
);

select is(
  (select claimed.base_estimate_json from analysis_claim as claimed limit 1),
  null::jsonb,
  'an unestimated base has no stored estimate'
);

select is(
  (select claimed.member_message from analysis_claim as claimed limit 1),
  'Analyze the current sourcing strategy.',
  'the claim carries the stored sentence'
);

-- ---------------------------------------------------------------------------
-- The completion guards
-- ---------------------------------------------------------------------------

select throws_ok(
  format(
    $$
      select private.complete_sourcing_chat_turn(
        %L::uuid, %L::uuid, %L::uuid,
        '{"kind":"checklist","filters":[],"ranking":[],"requirements":[],"definitions":[]}'::jsonb,
        'I changed it.', 'Filters', 'Criteria',
        '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
        null::jsonb, null::jsonb
      )
    $$,
    (select claimed.job_id from analysis_claim as claimed limit 1),
    (select claimed.ai_run_id from analysis_claim as claimed limit 1),
    (select claimed.claim_token from analysis_claim as claimed limit 1)
  ),
  '22023',
  'Sourcing chat turn completion input is invalid.',
  'an analysis cannot complete with a spec'
);

select throws_ok(
  format(
    $$
      select private.complete_sourcing_chat_turn(
        %L::uuid, %L::uuid, %L::uuid,
        null::jsonb, 'Which one?', null::text, null::text,
        '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
        '[{"id":"employer-type","prompt":"Startup or enterprise?","options":[{"id":"startup","label":"Startup"},{"id":"enterprise","label":"Enterprise"}],"defaultOptionId":"startup"}]'::jsonb,
        null::jsonb
      )
    $$,
    (select claimed.job_id from analysis_claim as claimed limit 1),
    (select claimed.ai_run_id from analysis_claim as claimed limit 1),
    (select claimed.claim_token from analysis_claim as claimed limit 1)
  ),
  '22023',
  'Sourcing chat turn completion input is invalid.',
  'an analysis cannot complete with a question bundle'
);

select throws_ok(
  format(
    $$
      select private.complete_sourcing_chat_turn(
        %L::uuid, %L::uuid, %L::uuid,
        null::jsonb, 'Analysis.', null::text, null::text,
        '[]'::jsonb, '{}'::jsonb, 10, 5, 0,
        '{"samples":[]}'::jsonb, '[]'::jsonb, null::jsonb, null::jsonb
      )
    $$,
    (select claimed.job_id from analysis_claim as claimed limit 1),
    (select claimed.ai_run_id from analysis_claim as claimed limit 1),
    (select claimed.claim_token from analysis_claim as claimed limit 1)
  ),
  '22023',
  'Sourcing chat turn completion input is invalid.',
  'an analysis cannot keep a people preview'
);

create temporary table analysis_completion on commit drop as
select completed.*
from analysis_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  null::jsonb, 'The title filter alone will sweep in people who only carry the word.',
  null::text, null::text, '[]'::jsonb,
  '{"assumptions":[],"questions":null,"reply":"The title filter alone will sweep in people who only carry the word.","spec":null}'::jsonb,
  40, 20, 0, null::jsonb, '[]'::jsonb, null::jsonb,
  '{"sampleSize":100,"matchCount":4,"nearMissCount":9,"totalCount":18000,"totalCountRelation":"exact","scannedCount":100,"peopleCreditsMilli":3000,"companyCreditsMilli":0,"companyFacts":{"cached":0,"fetched":0,"needed":0,"unfetched":0},"requirementPassCounts":[],"projection":null}'::jsonb
) as completed
limit 1;

select is(
  (select outcome from analysis_completion),
  'unchanged',
  'an analysis completes as unchanged with its estimate of the base'
);

select is(
  (select result_version_id from analysis_completion),
  null::uuid,
  'an analysis names no result version'
);

select is(
  (
    select turn_row.status || ':' || turn_row.kind || ':' || (turn_row.result_version_id is null)::text
      || ':' || (turn_row.questions_json is null)::text
    from app.sourcing_chat_turns as turn_row
    where turn_row.id = (select turn_id from analysis_turn)
  ),
  'succeeded:analysis:true:true',
  'the analysis succeeded with no result version and no questions'
);

select is(
  (select estimate_json ->> 'matchCount' from app.sourcing_chat_turns
    where id = (select turn_id from analysis_turn)),
  '4',
  'the estimate of the unchanged base is stored on the analysis turn'
);

select is(
  (
    select strategy_row.lock_version = before_row.lock_version
      and strategy_row.current_version_id is not distinct from before_row.current_version_id
      and strategy_row.latest_approved_version_id is not distinct from before_row.latest_approved_version_id
    from app.strategies as strategy_row
    cross join strategy_before as before_row
    where strategy_row.id = '00000000-0000-4000-8000-000000022161'
  ),
  true,
  'the analysis changed neither the lock, the current version nor the approval'
);

select is(
  (select pg_catalog.count(*)::integer from app.strategy_versions
    where strategy_id = '00000000-0000-4000-8000-000000022161'),
  (select version_count::integer from strategy_before),
  'the analysis appended no version'
);

select is(
  (
    select loaded.latest_estimate_json ->> 'matchCount'
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      '00000000-0000-4000-8000-000000022161'
    ) as loaded
  ),
  '4',
  'the workspace reads the analysis estimate as the current version''s estimate'
);

select is(
  (
    select loaded.turns_json -> 0 ->> 'kind'
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000022111',
      '00000000-0000-4000-8000-000000022101',
      '00000000-0000-4000-8000-000000022131',
      '00000000-0000-4000-8000-000000022161'
    ) as loaded
  ),
  'analysis',
  'the workspace read carries each turn''s kind'
);

-- Backdated so the next request is unambiguously later than this turn.
update app.sourcing_chat_turns
set created_at = pg_catalog.transaction_timestamp() - interval '40 seconds'
where id = (select turn_id from analysis_turn);

-- ---------------------------------------------------------------------------
-- A later turn on the same base reads the stored estimate and its own kind
-- ---------------------------------------------------------------------------

create temporary table later_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000022111',
  '00000000-0000-4000-8000-000000022101',
  '00000000-0000-4000-8000-000000022131',
  'Make it about sales growth',
  'analysis-kind-later-message',
  '00000000-0000-4000-8000-0000000221fe',
  null, null,
  '00000000-0000-4000-8000-000000022161',
  'message'
) as created;

create temporary table later_claim on commit drop as
select claimed.*
from later_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (select claimed.turn_kind || ':' || claimed.base_version_estimated::text
    from later_claim as claimed limit 1),
  'message:true',
  'the base version counts as estimated after an analysis estimated it'
);

select is(
  (select claimed.base_estimate_json ->> 'totalCount' from later_claim as claimed limit 1),
  '18000',
  'the claim hands the stored estimate to the later turn'
);

select is(
  (select claimed.recent_turns_json -> 0 ->> 'kind' from later_claim as claimed limit 1),
  'analysis',
  'the recent turns carry the analysis turn''s kind'
);

select is(
  (select claimed.recent_turns_json -> 0 ->> 'memberMessage' from later_claim as claimed limit 1),
  'Analyze the current sourcing strategy.',
  'the recent turns carry the stored sentence'
);

select throws_ok(
  format(
    $$
      select private.complete_sourcing_chat_turn(
        %L::uuid, %L::uuid, %L::uuid,
        null::jsonb, 'A reply.', null::text, null::text,
        '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb, null::jsonb,
        '{"sampleSize":100,"matchCount":4,"nearMissCount":9,"totalCount":18000,"totalCountRelation":"exact","scannedCount":100,"peopleCreditsMilli":3000,"companyCreditsMilli":0,"companyFacts":{"cached":0,"fetched":0,"needed":0,"unfetched":0},"requirementPassCounts":[],"projection":null}'::jsonb
      )
    $$,
    (select claimed.job_id from later_claim as claimed limit 1),
    (select claimed.ai_run_id from later_claim as claimed limit 1),
    (select claimed.claim_token from later_claim as claimed limit 1)
  ),
  '22023',
  'Sourcing chat turn completion input is invalid.',
  'a message turn still cannot keep an estimate without a spec'
);

-- ---------------------------------------------------------------------------
-- The table keeps an analysis to what an analysis may hold
-- ---------------------------------------------------------------------------

select throws_ok(
  format(
    $$
      update app.sourcing_chat_turns
      set answers_json = '[{"questionId":"q","prompt":"p","optionId":"o","label":"l"}]'::jsonb
      where id = %L::uuid
    $$,
    (select turn_id from analysis_turn)
  ),
  '23514',
  null,
  'an analysis cannot hold answers to a question bundle'
);

select throws_ok(
  format(
    $$
      update app.sourcing_chat_turns
      set result_version_id = '00000000-0000-4000-8000-000000022171'::uuid
      where id = %L::uuid
    $$,
    (select turn_id from analysis_turn)
  ),
  '23514',
  null,
  'an analysis cannot name a result version'
);

select throws_ok(
  format(
    $$
      update app.sourcing_chat_turns set kind = 'summary' where id = %L::uuid
    $$,
    (select turn_id from analysis_turn)
  ),
  '23514',
  null,
  'the kind is closed to message and analysis'
);

reset role;

select * from finish();
rollback;
