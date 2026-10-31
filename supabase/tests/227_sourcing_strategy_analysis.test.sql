-- PRO-467: the sourcing strategy analysis. The revision and its grants, the
-- kind and analysis_json columns and the suggestions table, the request door's
-- analysis rules and refusals, the claim's kind, envelope version and stored
-- base estimate, the completion guards and payload, the invariant that an
-- analysis never changes the strategy, the workspace read of a succeeded
-- analysis, and the apply and dismiss doors.
begin;

select plan(161);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

-- ---------------------------------------------------------------------------
-- Revision, grants and structure
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261021003749'
      and revision.minimum_runtime_revision = '20261021003749'
      and revision.release_sha is null
  ),
  'the strategy analysis revision pins the runtime floor to itself'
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

select has_function(
  'private', 'complete_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'jsonb', 'text', 'text', 'text', 'jsonb', 'jsonb', 'integer', 'integer', 'integer', 'jsonb', 'jsonb', 'jsonb', 'jsonb', 'jsonb'],
  'the completion door takes the analysis payload'
);

select has_function(
  'private', 'complete_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'jsonb', 'text', 'text', 'text', 'jsonb', 'jsonb', 'integer', 'integer', 'integer', 'jsonb', 'jsonb', 'jsonb', 'jsonb'],
  'the sixteen-argument completion stays as a wrapper'
);

select has_function(
  'private', 'apply_sourcing_analysis_suggestion',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'jsonb', 'text', 'text', 'text', 'uuid'],
  'the apply door exists'
);

select has_function(
  'private', 'set_sourcing_analysis_suggestion_status',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'text', 'uuid'],
  'the dismiss door exists'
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
  'private', 'complete_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'jsonb', 'text', 'text', 'text', 'jsonb', 'jsonb', 'integer', 'integer', 'integer', 'jsonb', 'jsonb', 'jsonb', 'jsonb', 'jsonb'],
  'provena_worker', array['EXECUTE'],
  'the worker runtime completes through the seventeen-argument door'
);

select function_privs_are(
  'private', 'complete_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'jsonb', 'text', 'text', 'text', 'jsonb', 'jsonb', 'integer', 'integer', 'integer', 'jsonb', 'jsonb', 'jsonb', 'jsonb', 'jsonb'],
  'provena_web', array[]::text[],
  'the web runtime cannot complete a turn'
);

select function_privs_are(
  'private', 'complete_sourcing_chat_turn',
  array['uuid', 'uuid', 'uuid', 'jsonb', 'text', 'text', 'text', 'jsonb', 'jsonb', 'integer', 'integer', 'integer', 'jsonb', 'jsonb', 'jsonb', 'jsonb'],
  'provena_worker', array['EXECUTE'],
  'the worker runtime keeps the sixteen-argument wrapper'
);

select function_privs_are(
  'private', 'apply_sourcing_analysis_suggestion',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'jsonb', 'text', 'text', 'text', 'uuid'],
  'provena_web', array['EXECUTE'],
  'the web runtime can apply a suggestion'
);

select function_privs_are(
  'private', 'apply_sourcing_analysis_suggestion',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'jsonb', 'text', 'text', 'text', 'uuid'],
  'provena_worker', array[]::text[],
  'the worker runtime cannot apply a suggestion'
);

select function_privs_are(
  'private', 'apply_sourcing_analysis_suggestion',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'jsonb', 'text', 'text', 'text', 'uuid'],
  'anon', array[]::text[],
  'the anonymous role cannot apply a suggestion'
);

select function_privs_are(
  'private', 'set_sourcing_analysis_suggestion_status',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'text', 'uuid'],
  'provena_web', array['EXECUTE'],
  'the web runtime can dismiss a suggestion'
);

select function_privs_are(
  'private', 'set_sourcing_analysis_suggestion_status',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'text', 'uuid'],
  'provena_worker', array[]::text[],
  'the worker runtime cannot dismiss a suggestion'
);

select function_privs_are(
  'private', 'sourcing_analysis_payload_is_valid', array['jsonb'],
  'provena_worker', array[]::text[],
  'the payload check is an internal helper with no worker grant'
);

select function_privs_are(
  'private', 'sourcing_analysis_payload_is_valid', array['jsonb'],
  'provena_web', array[]::text[],
  'the payload check is an internal helper with no web grant'
);

select col_not_null('app', 'sourcing_chat_turns', 'kind', 'a turn always has a kind');
select col_default_is('app', 'sourcing_chat_turns', 'kind', 'message', 'a turn is a message unless it says otherwise');
select col_is_null('app', 'sourcing_chat_turns', 'analysis_json', 'only an analysis has an analysis_json');

select has_table('app', 'sourcing_strategy_analysis_suggestions', 'the suggestions table exists');

select is(
  (select relrowsecurity from pg_catalog.pg_class
    where oid = 'app.sourcing_strategy_analysis_suggestions'::pg_catalog.regclass),
  true,
  'row level security is on for the suggestions'
);

select is(
  (select pg_catalog.array_agg(policyname::text order by policyname)
    from pg_catalog.pg_policies
    where schemaname = 'app' and tablename = 'sourcing_strategy_analysis_suggestions'),
  array['backup_select'],
  'the only policy is the backup read policy'
);

select table_privs_are(
  'app', 'sourcing_strategy_analysis_suggestions', 'provena_web', array[]::text[],
  'the web runtime holds no table privilege on the suggestions'
);

select table_privs_are(
  'app', 'sourcing_strategy_analysis_suggestions', 'provena_worker', array[]::text[],
  'the worker runtime holds no table privilege on the suggestions'
);

select table_privs_are(
  'app', 'sourcing_strategy_analysis_suggestions', 'provena_backup', array['SELECT'],
  'the backup role may only read the suggestions'
);

select col_is_unique(
  'app', 'sourcing_strategy_analysis_suggestions', array['turn_id', 'ordinal'],
  'a turn has one suggestion per ordinal'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one Role with an approved Role Brain and a thread whose current
-- version is approved, a blank thread, an archived thread, a thread for the
-- question-bundle check, and a second Role
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000022201');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000022211',
  '00000000-0000-4000-8000-000000022201',
  'strategy-analysis-fixture@example.test',
  'Strategy Analysis CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000022221',
  'Strategy Analysis Fixture',
  'strategy-analysis-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000022211'
);

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000022231',
    '00000000-0000-4000-8000-000000022221',
    'Head of Growth',
    'active',
    'America/New_York',
    '00000000-0000-4000-8000-000000022211'
  ),
  (
    '00000000-0000-4000-8000-000000022232',
    '00000000-0000-4000-8000-000000022221',
    'Other Role',
    'active',
    'America/New_York',
    '00000000-0000-4000-8000-000000022211'
  );

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000022241',
  '00000000-0000-4000-8000-000000022231'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000022251',
  '00000000-0000-4000-8000-000000022241',
  1, 'human_edit'::app.brain_version_source, 1,
  'strategy-analysis-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000022211'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000022251',
  latest_approved_version_id = '00000000-0000-4000-8000-000000022251'
where id = '00000000-0000-4000-8000-000000022241';

insert into app.strategies (id, role_id, thread_number)
values
  ('00000000-0000-4000-8000-000000022261', '00000000-0000-4000-8000-000000022231', 1),
  ('00000000-0000-4000-8000-000000022262', '00000000-0000-4000-8000-000000022231', 2),
  ('00000000-0000-4000-8000-000000022263', '00000000-0000-4000-8000-000000022231', 3),
  ('00000000-0000-4000-8000-000000022264', '00000000-0000-4000-8000-000000022231', 4),
  ('00000000-0000-4000-8000-000000022265', '00000000-0000-4000-8000-000000022232', 1);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000022271',
    '00000000-0000-4000-8000-000000022261', 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000022251',
    '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
    'Title includes Growth', 'No preferences yet', 'Synthetic analysis fixture.',
    '00000000-0000-4000-8000-000000022211'
  ),
  (
    '00000000-0000-4000-8000-000000022274',
    '00000000-0000-4000-8000-000000022264', 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000022251',
    '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
    'Title includes Growth', 'No preferences yet', 'Synthetic question fixture.',
    '00000000-0000-4000-8000-000000022211'
  );

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000022271',
  latest_approved_version_id = '00000000-0000-4000-8000-000000022271'
where id = '00000000-0000-4000-8000-000000022261';

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000022274'
where id = '00000000-0000-4000-8000-000000022264';

insert into app.strategy_approvals (id, strategy_version_id, approved_by_member_id, approved_at)
values (
  '00000000-0000-4000-8000-000000022272',
  '00000000-0000-4000-8000-000000022271',
  '00000000-0000-4000-8000-000000022211',
  pg_catalog.transaction_timestamp()
);

update app.strategies
set archived_at = pg_catalog.transaction_timestamp(),
  archived_by_member_id = '00000000-0000-4000-8000-000000022211'
where id = '00000000-0000-4000-8000-000000022263';

create temporary table strategy_before on commit drop as
select strategy_row.lock_version, strategy_row.current_version_id,
  strategy_row.latest_approved_version_id, strategy_row.title,
  (select pg_catalog.count(*) from app.strategy_versions as version_row
    where version_row.strategy_id = strategy_row.id) as version_count
from app.strategies as strategy_row
where strategy_row.id = '00000000-0000-4000-8000-000000022261';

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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      '',
      'analysis-first',
      '00000000-0000-4000-8000-0000000222f1',
      null, null,
      '00000000-0000-4000-8000-000000022261',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      null,
      'analysis-first',
      '00000000-0000-4000-8000-0000000222f1',
      null, null,
      '00000000-0000-4000-8000-000000022261',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      'Find growth people',
      'analysis-first',
      '00000000-0000-4000-8000-0000000222f1',
      null, null,
      '00000000-0000-4000-8000-000000022261',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      null,
      'analysis-second',
      '00000000-0000-4000-8000-0000000222f2',
      null, null,
      '00000000-0000-4000-8000-000000022261',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      'Find growth people',
      'analysis-message-while-running',
      '00000000-0000-4000-8000-0000000222f3',
      null, null,
      '00000000-0000-4000-8000-000000022261',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      null,
      'analysis-blank-thread',
      '00000000-0000-4000-8000-0000000222f4',
      null, null,
      '00000000-0000-4000-8000-000000022262',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      null,
      'analysis-archived',
      '00000000-0000-4000-8000-0000000222f5',
      null, null,
      '00000000-0000-4000-8000-000000022263',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      'Please be thorough',
      'analysis-with-words',
      '00000000-0000-4000-8000-0000000222f6',
      null, null,
      '00000000-0000-4000-8000-000000022261',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      null,
      'analysis-with-answers',
      '00000000-0000-4000-8000-0000000222f7',
      '00000000-0000-4000-8000-000000022299',
      '[{"questionId":"q","optionId":"o"}]'::jsonb,
      '00000000-0000-4000-8000-000000022261',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      'Find growth people',
      'analysis-unknown',
      '00000000-0000-4000-8000-0000000222f8',
      null, null,
      '00000000-0000-4000-8000-000000022261',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      'Find growth people',
      'analysis-null',
      '00000000-0000-4000-8000-0000000222f9',
      null, null,
      '00000000-0000-4000-8000-000000022261',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022299',
      '00000000-0000-4000-8000-000000022231',
      null,
      'analysis-forbidden',
      '00000000-0000-4000-8000-0000000222fa',
      null, null,
      '00000000-0000-4000-8000-000000022261',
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
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      '',
      'analysis-wrapper-blank',
      '00000000-0000-4000-8000-0000000222fb',
      null, null,
      '00000000-0000-4000-8000-000000022261'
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
where ai_row.idempotency_key = 'analysis-first';

select is(
  (select pg_catalog.count(*)::integer from app.sourcing_chat_turns
    where strategy_id = '00000000-0000-4000-8000-000000022261'),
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
  '00000000-0000-4000-8000-000000022271'::uuid,
  'the analysis pins the thread''s current version as its base'
);

select is(
  (select ai_row.capability || ':' || ai_row.prompt_version_id::text
    from app.ai_runs as ai_row where ai_row.id = (select ai_run_id from analysis_turn)),
  'sourcing_strategy_analysis:c8000000-0000-4000-8000-000000000001',
  'the AI run is recorded under the analysis capability, pinned to its prompt'
);

select is(
  (select input_manifest_json ->> 'turnKind' || ':' || (input_manifest_json ->> 'schemaVersion')
    from app.ai_runs where id = (select ai_run_id from analysis_turn)),
  'analysis:1',
  'the AI run records the kind of turn and the analysis envelope version'
);

select is(
  (select title from app.strategies where id = '00000000-0000-4000-8000-000000022261'),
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
-- The prompt gate: an analysis needs its own active prompt
-- ---------------------------------------------------------------------------

savepoint prompt_gate;

update app.ai_prompt_versions
set retired_at = pg_catalog.transaction_timestamp()
where capability = 'sourcing_strategy_analysis';

reset role;
set local role provena_web;
select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      null,
      'analysis-no-prompt',
      '00000000-0000-4000-8000-0000000222fe',
      null, null,
      '00000000-0000-4000-8000-000000022264',
      'analysis'
    )
  ),
  'prompt_unavailable',
  'an analysis is refused without an active analysis prompt'
);
reset role;
set local role provena_migrator;

rollback to savepoint prompt_gate;

-- ---------------------------------------------------------------------------
-- The role brain gate holds for an analysis
-- ---------------------------------------------------------------------------

update app.role_brains
set latest_approved_version_id = null
where id = '00000000-0000-4000-8000-000000022241';

reset role;
set local role provena_web;
select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      null,
      'analysis-brain',
      '00000000-0000-4000-8000-0000000222fd',
      null, null,
      '00000000-0000-4000-8000-000000022264',
      'analysis'
    )
  ),
  'role_brain_not_approved',
  'an analysis needs an approved Role Brain'
);
reset role;
set local role provena_migrator;

update app.role_brains
set latest_approved_version_id = '00000000-0000-4000-8000-000000022251'
where id = '00000000-0000-4000-8000-000000022241';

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
  (select claimed.schema_version from analysis_claim as claimed limit 1),
  1,
  'the claim hands an analysis its own envelope version'
);

select is(
  (select claimed.prompt_template like 'Assess a recruiter''s sourcing strategy%'
    from analysis_claim as claimed limit 1),
  true,
  'the claim hands an analysis its own prompt'
);

select is(
  (select claimed.output_schema_json -> 'required' from analysis_claim as claimed limit 1),
  '["verdict","summary","suggestions"]'::jsonb,
  'the claim hands an analysis its own output schema'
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

create temporary table analysis_payload on commit drop as
select
  '{"verdict":"too_broad","summary":"The title filter alone will sweep in people who only carry the word.","facts":{"droppedSuggestionCount":0,"poolSize":18000,"quantified":true,"requirementCount":0,"sampleSize":100,"samplePassCount":4,"totalCountRelation":"exact"},"suggestions":[
    {"ordinal":1,"kind":"add_requirement","title":"Check that their current work is selling","why":"A title word does not show the work.","impact":"narrows","change":{"requirement":{"id":"sells-for-a-living","label":"Current work is selling","rule":{"kind":"judgement","text":"Is their current job selling?"},"allowance":{"min":null,"max":null},"origin":"agent"}},"grounded":[]},
    {"ordinal":2,"kind":"change_pool_filter","title":"Add sales titles","why":"Sellers are not all titled Growth.","impact":"widens","change":{"filterField":"current_title","filterMode":"include","addValues":["Account Executive"]},"grounded":[]},
    {"ordinal":3,"kind":"add_preference","title":"Rank experiment runners higher","why":"Keeps the growth signal without filtering.","impact":"order_only","change":{"preference":{"kind":"judgement","text":"Has run growth experiments","weight":"medium"}},"grounded":[{"companyId":4242,"name":"Ramp"}]}
  ]}'::jsonb as payload;

select throws_ok(
  format(
    $$
      select private.complete_sourcing_chat_turn(
        %L::uuid, %L::uuid, %L::uuid,
        '{"kind":"checklist","filters":[],"ranking":[],"requirements":[],"definitions":[]}'::jsonb,
        'I changed it.', 'Filters', 'Criteria',
        '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
        null::jsonb, null::jsonb, (select payload from analysis_payload)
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
        null::jsonb, (select payload from analysis_payload)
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
        '{"samples":[]}'::jsonb, '[]'::jsonb, null::jsonb, null::jsonb,
        (select payload from analysis_payload)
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

select throws_ok(
  format(
    $$
      select private.complete_sourcing_chat_turn(
        %L::uuid, %L::uuid, %L::uuid,
        null::jsonb, 'Analysis.', null::text, null::text,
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
  'the sixteen-argument wrapper cannot complete an analysis'
);

select throws_ok(
  format(
    $$
      select private.complete_sourcing_chat_turn(
        %L::uuid, %L::uuid, %L::uuid,
        null::jsonb, 'Analysis.', null::text, null::text,
        '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
        null::jsonb, null::jsonb, null::jsonb
      )
    $$,
    (select claimed.job_id from analysis_claim as claimed limit 1),
    (select claimed.ai_run_id from analysis_claim as claimed limit 1),
    (select claimed.claim_token from analysis_claim as claimed limit 1)
  ),
  '22023',
  'Sourcing chat turn completion input is invalid.',
  'an analysis cannot complete without its assessment'
);

select ok(
  private.sourcing_analysis_payload_is_valid((select payload from analysis_payload)),
  'the reviewed payload shape is valid'
);

select ok(
  not private.sourcing_analysis_payload_is_valid(
    jsonb_set((select payload from analysis_payload), '{verdict}', '"unsure"')
  ),
  'an unknown verdict is refused'
);

select ok(
  not private.sourcing_analysis_payload_is_valid(
    jsonb_set((select payload from analysis_payload), '{suggestions,1,ordinal}', '3')
  ),
  'suggestions must be numbered 1..n in order'
);

select ok(
  not private.sourcing_analysis_payload_is_valid(
    (select payload from analysis_payload) || '{"extra":true}'::jsonb
  ),
  'an unknown top-level key is refused'
);

select ok(
  not private.sourcing_analysis_payload_is_valid(
    jsonb_set((select payload from analysis_payload), '{suggestions,0,kind}', '"rewrite_everything"')
  ),
  'an unknown suggestion kind is refused'
);

select ok(
  not private.sourcing_analysis_payload_is_valid(
    jsonb_set(
      (select payload from analysis_payload), '{suggestions}',
      (select pg_catalog.jsonb_agg(
        jsonb_set(suggestion.value, '{ordinal}', to_jsonb(suggestion.position))
      )
      from jsonb_array_elements(
        (select payload -> 'suggestions' from analysis_payload) ||
        (select payload -> 'suggestions' from analysis_payload)
      ) with ordinality as suggestion(value, position))
    )
  ),
  'more than five suggestions are refused'
);

select ok(
  not private.sourcing_analysis_payload_is_valid(
    jsonb_set((select payload from analysis_payload), '{suggestions,0,title}', to_jsonb(repeat('x', 121)))
  ),
  'an over-long title is refused'
);

create temporary table analysis_completion on commit drop as
select completed.*
from analysis_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  null::jsonb, 'The title filter alone will sweep in people who only carry the word.',
  null::text, null::text, '[]'::jsonb,
  '{"verdict":"too_broad"}'::jsonb,
  40, 20, 0, null::jsonb, '[]'::jsonb, null::jsonb,
  '{"sampleSize":100,"matchCount":4,"nearMissCount":9,"totalCount":18000,"totalCountRelation":"exact","scannedCount":100,"peopleCreditsMilli":3000,"companyCreditsMilli":0,"companyFacts":{"cached":0,"fetched":0,"needed":0,"unfetched":0},"requirementPassCounts":[],"projection":null}'::jsonb,
  (select payload from analysis_payload)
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
  (select analysis_json from app.sourcing_chat_turns
    where id = (select turn_id from analysis_turn)),
  (select payload - 'suggestions' from analysis_payload),
  'the verdict, summary and facts are stored on the turn'
);

select is(
  (select pg_catalog.count(*)::integer
    from app.sourcing_strategy_analysis_suggestions
    where turn_id = (select turn_id from analysis_turn) and status = 'pending'),
  3,
  'three pending suggestion rows were written with the turn'
);

select is(
  (select pg_catalog.string_agg(ordinal::text || ':' || kind, ',' order by ordinal)
    from app.sourcing_strategy_analysis_suggestions
    where turn_id = (select turn_id from analysis_turn)),
  '1:add_requirement,2:change_pool_filter,3:add_preference',
  'the suggestions keep their ordinal and kind'
);

select is(
  (select grounded_json from app.sourcing_strategy_analysis_suggestions
    where turn_id = (select turn_id from analysis_turn) and ordinal = 3),
  '[{"companyId":4242,"name":"Ramp"}]'::jsonb,
  'the companies the turn grounded are kept with the suggestion'
);

select is(
  (select strategy_id::text || ':' || role_id::text
    from app.sourcing_strategy_analysis_suggestions
    where turn_id = (select turn_id from analysis_turn) and ordinal = 1),
  '00000000-0000-4000-8000-000000022261:00000000-0000-4000-8000-000000022231',
  'a suggestion takes its thread and Role from its turn'
);

select is(
  (select ai_row.output_schema_version from app.ai_runs as ai_row
    where ai_row.id = (select ai_run_id from analysis_turn)),
  1,
  'the AI run records the analysis envelope version'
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
    where strategy_row.id = '00000000-0000-4000-8000-000000022261'
  ),
  true,
  'the analysis changed neither the lock, the current version nor the approval'
);

select is(
  (select pg_catalog.count(*)::integer from app.strategy_versions
    where strategy_id = '00000000-0000-4000-8000-000000022261'),
  (select version_count::integer from strategy_before),
  'the analysis appended no version'
);

select is(
  (select outcome from private.complete_sourcing_chat_turn(
    (select job_run_id from analysis_turn), (select ai_run_id from analysis_turn),
    (select claimed.claim_token from analysis_claim as claimed limit 1),
    null::jsonb, 'The title filter alone will sweep in people who only carry the word.',
    null::text, null::text, '[]'::jsonb, '{"verdict":"too_broad"}'::jsonb,
    40, 20, 0, null::jsonb, '[]'::jsonb, null::jsonb, null::jsonb,
    (select payload from analysis_payload)
  )),
  'stale',
  'a settled analysis cannot be completed again: the claim token is spent'
);

select is(
  (select pg_catalog.count(*)::integer
    from app.sourcing_strategy_analysis_suggestions
    where turn_id = (select turn_id from analysis_turn)),
  3,
  'a replayed completion wrote no second set of suggestions'
);

-- ---------------------------------------------------------------------------
-- The workspace read of a succeeded analysis
-- ---------------------------------------------------------------------------

select is(
  (
    select loaded.latest_estimate_json ->> 'matchCount'
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      '00000000-0000-4000-8000-000000022261'
    ) as loaded
  ),
  '4',
  'the workspace reads the analysis estimate as the current version''s estimate'
);

create temporary table loaded_analysis on commit drop as
select loaded.turns_json -> 0 as turn
from private.load_sourcing_workspace(
  '00000000-0000-4000-8000-000000022211',
  '00000000-0000-4000-8000-000000022201',
  '00000000-0000-4000-8000-000000022231',
  '00000000-0000-4000-8000-000000022261'
) as loaded;

select is(
  (select turn ->> 'kind' from loaded_analysis),
  'analysis',
  'the workspace read carries each turn''s kind'
);

select is(
  (select turn ->> 'baseVersionNumber' from loaded_analysis),
  '1',
  'the workspace read carries the number of the version a turn was based on'
);

select is(
  (select turn #>> '{analysis,verdict}' from loaded_analysis),
  'too_broad',
  'the workspace read carries the verdict of a succeeded analysis'
);

select is(
  (select pg_catalog.jsonb_array_length(turn #> '{analysis,suggestions}') from loaded_analysis),
  3,
  'the workspace read carries every suggestion'
);

select is(
  (select pg_catalog.array_agg(key order by key)
    from loaded_analysis, jsonb_object_keys(turn #> '{analysis,suggestions,0}') as key),
  array['appliedVersionId', 'appliedVersionNumber', 'change', 'grounded', 'id', 'impact', 'kind', 'ordinal', 'status', 'title', 'why'],
  'a suggestion carries exactly its documented keys'
);

select is(
  (select turn #>> '{analysis,suggestions,0,status}' from loaded_analysis),
  'pending',
  'a fresh suggestion is pending'
);

-- Backdated so the next requests are unambiguously later than this turn.
update app.sourcing_chat_turns
set created_at = pg_catalog.transaction_timestamp() - interval '40 seconds'
where id = (select turn_id from analysis_turn);

-- ---------------------------------------------------------------------------
-- A later message on the same base reads the stored estimate, and never sees
-- the analysis as conversation
-- ---------------------------------------------------------------------------

create temporary table later_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000022211',
  '00000000-0000-4000-8000-000000022201',
  '00000000-0000-4000-8000-000000022231',
  'Make it about sales growth',
  'analysis-later-message',
  '00000000-0000-4000-8000-0000000222fc',
  null, null,
  '00000000-0000-4000-8000-000000022261',
  'message'
) as created;

create temporary table later_claim on commit drop as
select claimed.*
from later_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

-- A message request hashes exactly what it hashed before analyses existed, so
-- a retry that straddles the deploy still replays.
select is(
  (
    select record_row.request_hash
    from app.idempotency_records as record_row
    where record_row.scope = 'sourcing_chat_turn:00000000-0000-4000-8000-000000022231'
      and record_row.idempotency_key = 'analysis-later-message'
  ),
  pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', '00000000-0000-4000-8000-000000022231'::uuid,
          'strategyId', '00000000-0000-4000-8000-000000022261'::uuid,
          'message', 'Make it about sales growth'::text,
          'roleBrainVersionId', (
            select brain_row.current_version_id
            from app.role_brains as brain_row
            where brain_row.role_id = '00000000-0000-4000-8000-000000022231'
          ),
          'companyBrainVersionId', (
            select company_brain_row.current_version_id
            from app.company_brains as company_brain_row
            join app.roles as role_row on role_row.company_id = company_brain_row.company_id
            where role_row.id = '00000000-0000-4000-8000-000000022231'
          ),
          'promptVersionId', (select claimed.prompt_version_id from later_claim as claimed limit 1)
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  ),
  'a message request hash has no kind member'
);

select is(
  (select claimed.turn_kind || ':' || claimed.schema_version::text || ':' || claimed.base_version_estimated::text
    from later_claim as claimed limit 1),
  'message:6:true',
  'a message is read in envelope version 6, and the base counts as estimated after an analysis estimated it'
);

select is(
  (select claimed.base_estimate_json ->> 'totalCount' from later_claim as claimed limit 1),
  '18000',
  'the claim hands the stored estimate to the later turn'
);

select is(
  (select claimed.recent_turns_json from later_claim as claimed limit 1),
  '[]'::jsonb,
  'the analysis is not offered to a later turn as history'
);

select is(
  (select claimed.prompt_template like 'You are a recruiting sourcer for the Company and Role named in the input.%'
    from later_claim as claimed limit 1),
  true,
  'a message is still pinned to the sourcing chat prompt'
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

select throws_ok(
  format(
    $$
      select private.complete_sourcing_chat_turn(
        %L::uuid, %L::uuid, %L::uuid,
        null::jsonb, 'A reply.', null::text, null::text,
        '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb, null::jsonb,
        null::jsonb, (select payload from analysis_payload)
      )
    $$,
    (select claimed.job_id from later_claim as claimed limit 1),
    (select claimed.ai_run_id from later_claim as claimed limit 1),
    (select claimed.claim_token from later_claim as claimed limit 1)
  ),
  '22023',
  'Sourcing chat turn completion input is invalid.',
  'a message turn cannot carry an analysis'
);

select is(
  (select outcome from private.complete_sourcing_chat_turn(
    (select claimed.job_id from later_claim as claimed limit 1),
    (select claimed.ai_run_id from later_claim as claimed limit 1),
    (select claimed.claim_token from later_claim as claimed limit 1),
    null::jsonb, 'Which sales?', null::text, null::text, '[]'::jsonb, '{}'::jsonb,
    10, 5, 0, null::jsonb, '[]'::jsonb, null::jsonb, null::jsonb
  )),
  'unchanged',
  'the sixteen-argument wrapper still completes a message turn'
);

select is(
  (
    select loaded.turns_json -> 1 -> 'analysis'
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      '00000000-0000-4000-8000-000000022261'
    ) as loaded
  ),
  'null'::jsonb,
  'a message turn has no analysis'
);

-- ---------------------------------------------------------------------------
-- An analysis never makes a pending question bundle stale
-- ---------------------------------------------------------------------------

create temporary table question_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000022211',
  '00000000-0000-4000-8000-000000022201',
  '00000000-0000-4000-8000-000000022231',
  'Find sellers',
  'analysis-question-message',
  '00000000-0000-4000-8000-0000000222e1',
  null, null,
  '00000000-0000-4000-8000-000000022264',
  'message'
) as created;

grant select on question_request to provena_web;

create temporary table question_claim on commit drop as
select claimed.*
from question_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (select outcome from private.complete_sourcing_chat_turn(
    (select claimed.job_id from question_claim as claimed limit 1),
    (select claimed.ai_run_id from question_claim as claimed limit 1),
    (select claimed.claim_token from question_claim as claimed limit 1),
    null::jsonb, 'Startup or enterprise?', null::text, null::text, '[]'::jsonb, '{}'::jsonb,
    10, 5, 0, null::jsonb, '[]'::jsonb,
    '[{"id":"employer-type","prompt":"Startup or enterprise?","options":[{"id":"startup","label":"Startup"},{"id":"enterprise","label":"Enterprise"}],"defaultOptionId":"startup"}]'::jsonb,
    null::jsonb
  )),
  'unchanged',
  'a question bundle is asked on the fourth thread'
);

update app.sourcing_chat_turns
set created_at = pg_catalog.transaction_timestamp() - interval '30 seconds'
where id = (select turn_id from question_request);

reset role;
set local role provena_web;

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      null,
      'analysis-after-question',
      '00000000-0000-4000-8000-0000000222e2',
      null, null,
      '00000000-0000-4000-8000-000000022264',
      'analysis'
    )
  ),
  'created',
  'an analysis can run while a question bundle waits for an answer'
);

reset role;
set local role provena_migrator;

create temporary table question_analysis_request on commit drop as
select turn_row.id as turn_id, turn_row.job_run_id as job_id
from app.sourcing_chat_turns as turn_row
join app.ai_runs as ai_row on ai_row.id = turn_row.ai_run_id
where ai_row.idempotency_key = 'analysis-after-question';

create temporary table question_analysis_claim on commit drop as
select claimed.*
from question_analysis_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (select outcome from private.complete_sourcing_chat_turn(
    (select claimed.job_id from question_analysis_claim as claimed limit 1),
    (select claimed.ai_run_id from question_analysis_claim as claimed limit 1),
    (select claimed.claim_token from question_analysis_claim as claimed limit 1),
    null::jsonb, 'Nothing to change.', null::text, null::text, '[]'::jsonb, '{}'::jsonb,
    10, 5, 0, null::jsonb, '[]'::jsonb, null::jsonb, null::jsonb,
    '{"verdict":"about_right","summary":"Nothing to change.","facts":{"droppedSuggestionCount":0,"poolSize":null,"quantified":false,"requirementCount":0,"sampleSize":null,"samplePassCount":null,"totalCountRelation":null},"suggestions":[]}'::jsonb
  )),
  'unchanged',
  'an analysis with no suggestion completes'
);

update app.sourcing_chat_turns
set created_at = pg_catalog.transaction_timestamp() - interval '20 seconds'
where id = (select turn_id from question_analysis_request);

reset role;
set local role provena_web;

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      null,
      'analysis-answer-after-analysis',
      '00000000-0000-4000-8000-0000000222e3',
      (select turn_id from question_request),
      '[{"questionId":"employer-type","optionId":"startup"}]'::jsonb,
      '00000000-0000-4000-8000-000000022264',
      'message'
    )
  ),
  'created',
  'the question bundle can still be answered after an analysis ran'
);

reset role;
set local role provena_migrator;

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
      set result_version_id = '00000000-0000-4000-8000-000000022271'::uuid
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

select throws_ok(
  format(
    $$
      update app.sourcing_chat_turns set analysis_json = '{}'::jsonb where id = %L::uuid
    $$,
    (select turn_id from later_request)
  ),
  '23514',
  null,
  'only an analysis can hold an analysis_json'
);

select throws_ok(
  format(
    $$
      update app.sourcing_strategy_analysis_suggestions
      set status = 'applied'
      where turn_id = %L::uuid and ordinal = 1
    $$,
    (select turn_id from analysis_turn)
  ),
  '23514',
  null,
  'a suggestion cannot be applied without a version'
);

select throws_ok(
  format(
    $$
      update app.sourcing_strategy_analysis_suggestions
      set status = 'dismissed'
      where turn_id = %L::uuid and ordinal = 1
    $$,
    (select turn_id from analysis_turn)
  ),
  '23514',
  null,
  'a suggestion cannot be dismissed without a time'
);

select throws_ok(
  format(
    $$
      update app.sourcing_strategy_analysis_suggestions
      set applied_version_id = '00000000-0000-4000-8000-000000022274'::uuid,
        status = 'applied', applied_at = pg_catalog.transaction_timestamp()
      where turn_id = %L::uuid and ordinal = 1
    $$,
    (select turn_id from analysis_turn)
  ),
  '23503',
  null,
  'an applied version must belong to the suggestion''s own thread'
);

-- ---------------------------------------------------------------------------
-- The chat window counts messages only, and the newest analysis rides along
-- ---------------------------------------------------------------------------

savepoint turn_window;

do $window$
declare
  position integer;
  requested record;
  claimed record;
begin
  for position in 1..22 loop
    select created.* into requested
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      'Window message ' || position::text,
      'window-message-' || position::text,
      pg_catalog.gen_random_uuid(),
      null, null,
      '00000000-0000-4000-8000-000000022261',
      'message'
    ) as created;
    select turn_claim.* into claimed
    from private.claim_sourcing_chat_turn(requested.job_id) as turn_claim;
    perform private.complete_sourcing_chat_turn(
      requested.job_id, claimed.ai_run_id, claimed.claim_token,
      null::jsonb, 'Window reply', null::text, null::text, '[]'::jsonb,
      '{}'::jsonb, 1, 1, 0, null::jsonb, '[]'::jsonb, null::jsonb, null::jsonb
    );
    update app.sourcing_chat_turns
    set created_at = pg_catalog.transaction_timestamp()
      + (position::text || ' seconds')::interval
    where id = requested.turn_id;
  end loop;
end
$window$;

create temporary table window_read on commit drop as
select loaded.turns_json
from private.load_sourcing_workspace(
  '00000000-0000-4000-8000-000000022211',
  '00000000-0000-4000-8000-000000022201',
  '00000000-0000-4000-8000-000000022231',
  '00000000-0000-4000-8000-000000022261'
) as loaded;

select is(
  (select pg_catalog.count(*)::integer
    from window_read as read_row
    cross join lateral pg_catalog.jsonb_array_elements(read_row.turns_json) as turn_row(value)
    where turn_row.value ->> 'kind' = 'message'),
  20,
  'the window carries the twenty newest message turns'
);

select is(
  (select turn_row.value ->> 'memberMessage'
    from window_read as read_row
    cross join lateral pg_catalog.jsonb_array_elements(read_row.turns_json)
      with ordinality as turn_row(value, item_position)
    where turn_row.value ->> 'kind' = 'message'
    order by turn_row.item_position
    limit 1),
  'Window message 3',
  'the oldest message in the window is the twentieth newest, whatever analyses were requested since'
);

select is(
  (select pg_catalog.count(*)::integer
    from window_read as read_row
    cross join lateral pg_catalog.jsonb_array_elements(read_row.turns_json) as turn_row(value)
    where turn_row.value ->> 'kind' = 'analysis'),
  1,
  'exactly one analysis rides along'
);

select is(
  (select turn_row.value ->> 'id'
    from window_read as read_row
    cross join lateral pg_catalog.jsonb_array_elements(read_row.turns_json) as turn_row(value)
    where turn_row.value ->> 'kind' = 'analysis'),
  (select newest_row.id::text
    from app.sourcing_chat_turns as newest_row
    where newest_row.strategy_id = '00000000-0000-4000-8000-000000022261'
      and newest_row.kind = 'analysis'
    order by newest_row.created_at desc, newest_row.id desc
    limit 1),
  'the analysis that rides along is the thread''s newest, though twenty-two messages are newer'
);

-- A strategy from before checklists cannot take a suggestion, so asking for an
-- analysis of one is refused before any model call is queued.
insert into app.strategies (id, role_id, thread_number)
values ('00000000-0000-4000-8000-000000022266', '00000000-0000-4000-8000-000000022231', 5);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000022276',
  '00000000-0000-4000-8000-000000022266', 1,
  'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000022251',
  '{"filters":[{"placeholder":true}],"ranking":[],"sort":"stable"}'::jsonb,
  'Title includes Growth', 'No preferences yet', 'Synthetic legacy fixture.',
  '00000000-0000-4000-8000-000000022211'
);

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000022276'
where id = '00000000-0000-4000-8000-000000022266';

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      '',
      'analysis-legacy',
      pg_catalog.gen_random_uuid(),
      null, null,
      '00000000-0000-4000-8000-000000022266',
      'analysis'
    )
  ),
  'strategy_not_checklist',
  'an analysis of a strategy from before checklists is refused'
);

select is(
  (select pg_catalog.count(*)::integer from app.sourcing_chat_turns
    where strategy_id = '00000000-0000-4000-8000-000000022266'),
  0,
  'the refused analysis queued nothing'
);

rollback to savepoint turn_window;

-- ---------------------------------------------------------------------------
-- Apply, as the web runtime
-- ---------------------------------------------------------------------------

create temporary table suggestion_ids on commit drop as
select suggestion_row.ordinal, suggestion_row.id
from app.sourcing_strategy_analysis_suggestions as suggestion_row
where suggestion_row.turn_id = (select turn_id from analysis_turn);

create temporary table apply_spec on commit drop as
select '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"sells-for-a-living"}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb as spec;

grant select on suggestion_ids, apply_spec, strategy_before to provena_web;

reset role;
set local role provena_web;

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022299',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 1),
    (select lock_version from strategy_before), '00000000-0000-4000-8000-000000022271',
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 1: Check',
    '00000000-0000-4000-8000-0000000222d1'
  )),
  'actor_forbidden',
  'apply checks the active Member pair first'
);

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 1),
    (select lock_version from strategy_before), '00000000-0000-4000-8000-000000022271',
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 1: Check',
    null
  )),
  'invalid_request',
  'apply needs a correlation id'
);

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    '00000000-0000-4000-8000-0000000222ee',
    (select lock_version from strategy_before), '00000000-0000-4000-8000-000000022271',
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 1: Check',
    '00000000-0000-4000-8000-0000000222d1'
  )),
  'suggestion_not_found',
  'an id that names no suggestion is not found'
);

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022264',
    (select id from suggestion_ids where ordinal = 1),
    1, '00000000-0000-4000-8000-000000022274',
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 1: Check',
    '00000000-0000-4000-8000-0000000222d1'
  )),
  'suggestion_not_found',
  'a suggestion of another thread is not found through this thread'
);

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022232', '00000000-0000-4000-8000-000000022265',
    (select id from suggestion_ids where ordinal = 1),
    1, '00000000-0000-4000-8000-000000022274',
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 1: Check',
    '00000000-0000-4000-8000-0000000222d1'
  )),
  'suggestion_not_found',
  'a suggestion of another Role is not found through that Role'
);

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022263',
    (select id from suggestion_ids where ordinal = 1),
    1, '00000000-0000-4000-8000-000000022271',
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 1: Check',
    '00000000-0000-4000-8000-0000000222d1'
  )),
  'thread_archived',
  'an archived thread accepts no apply'
);

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022262',
    (select id from suggestion_ids where ordinal = 1),
    1, '00000000-0000-4000-8000-000000022271',
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 1: Check',
    '00000000-0000-4000-8000-0000000222d1'
  )),
  'suggestion_not_found',
  'a blank thread does not hold the suggestion either'
);

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 1),
    (select lock_version from strategy_before), '00000000-0000-4000-8000-000000022274',
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 1: Check',
    '00000000-0000-4000-8000-0000000222d1'
  )),
  'conflict',
  'a version that is no longer current is a conflict'
);

reset role;
set local role provena_migrator;

select is(
  (select status from app.sourcing_strategy_analysis_suggestions
    where id = (select id from suggestion_ids where ordinal = 1)),
  'pending',
  'a refused apply leaves the suggestion pending'
);

select is(
  (select pg_catalog.count(*)::integer from app.strategy_versions
    where strategy_id = '00000000-0000-4000-8000-000000022261'),
  (select version_count::integer from strategy_before),
  'a refused apply wrote no version'
);

reset role;
set local role provena_web;

create temporary table first_apply on commit drop as
select applied.*
from private.apply_sourcing_analysis_suggestion(
  '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
  '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
  (select id from suggestion_ids where ordinal = 1),
  (select lock_version from strategy_before), '00000000-0000-4000-8000-000000022271',
  (select spec from apply_spec), 'Title: Growth', 'Requirement: selling',
  'Applied analysis suggestion 1: Check that their current work is selling',
  '00000000-0000-4000-8000-0000000222d1'
) as applied;

grant select on first_apply to provena_migrator, provena_web;

select is(
  (select outcome || ':' || version_number::text from first_apply),
  'saved:2',
  'applying a suggestion saves version 2'
);

reset role;
set local role provena_migrator;

select is(
  (select version_row.source::text || ':' || version_row.change_reason
    from app.strategy_versions as version_row
    where version_row.id = (select version_id from first_apply)),
  'human_edit:Applied analysis suggestion 1: Check that their current work is selling',
  'the version is an ordinary human edit that names the suggestion'
);

select is(
  (select strategy_row.current_version_id from app.strategies as strategy_row
    where strategy_row.id = '00000000-0000-4000-8000-000000022261'),
  (select version_id from first_apply),
  'the current pointer moved to the new version'
);

select is(
  (select strategy_row.latest_approved_version_id from app.strategies as strategy_row
    where strategy_row.id = '00000000-0000-4000-8000-000000022261'),
  '00000000-0000-4000-8000-000000022271'::uuid,
  'the approval stays on the old version, so the new current version is unapproved'
);

select is(
  (select suggestion_row.status || ':' || (suggestion_row.applied_version_id = (select version_id from first_apply))::text
    || ':' || (suggestion_row.applied_at is not null)::text
    from app.sourcing_strategy_analysis_suggestions as suggestion_row
    where suggestion_row.id = (select id from suggestion_ids where ordinal = 1)),
  'applied:true:true',
  'the suggestion is applied with its version'
);

select is(
  (select (after_json ->> 'versionNumber') || ':' || (after_json ->> 'kind')
    from app.audit_events
    where action = 'sourcing.analysis_suggestion_applied'
      and resource_id = (select id from suggestion_ids where ordinal = 1)),
  '2:add_requirement',
  'the apply is audited by kind and version number, without content'
);

reset role;
set local role provena_web;

select is(
  (select outcome || ':' || version_number::text from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 1),
    (select lock_version from strategy_before) + 1, (select version_id from first_apply),
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 1: Again',
    '00000000-0000-4000-8000-0000000222d2'
  )),
  'already_applied:2',
  'applying the same suggestion again answers with the version it saved'
);

reset role;
set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer from app.strategy_versions
    where strategy_id = '00000000-0000-4000-8000-000000022261'),
  2,
  'a second press wrote no second version'
);

reset role;
set local role provena_web;

select is(
  (select outcome from private.set_sourcing_analysis_suggestion_status(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 1), 'dismissed',
    '00000000-0000-4000-8000-0000000222c1'
  )),
  'suggestion_applied',
  'an applied suggestion cannot be dismissed'
);

select is(
  (select outcome || ':' || status from private.set_sourcing_analysis_suggestion_status(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 2), 'dismissed',
    '00000000-0000-4000-8000-0000000222c2'
  )),
  'updated:dismissed',
  'a pending suggestion can be dismissed'
);

select is(
  (select outcome from private.set_sourcing_analysis_suggestion_status(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 2), 'dismissed',
    '00000000-0000-4000-8000-0000000222c3'
  )),
  'unchanged',
  'dismissing again changes nothing'
);

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 2),
    (select lock_version from strategy_before) + 1, (select version_id from first_apply),
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 2: Add',
    '00000000-0000-4000-8000-0000000222d3'
  )),
  'suggestion_dismissed',
  'a dismissed suggestion is not applied'
);

select is(
  (select outcome || ':' || status from private.set_sourcing_analysis_suggestion_status(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 2), 'pending',
    '00000000-0000-4000-8000-0000000222c4'
  )),
  'updated:pending',
  'a dismissal can be undone'
);

reset role;
set local role provena_migrator;

select is(
  (select suggestion_row.status || ':' || (suggestion_row.dismissed_at is null)::text
    from app.sourcing_strategy_analysis_suggestions as suggestion_row
    where suggestion_row.id = (select id from suggestion_ids where ordinal = 2)),
  'pending:true',
  'an undone dismissal is pending with no dismissal time'
);

select is(
  (select pg_catalog.array_agg(action order by action)
    from app.audit_events
    where resource_id = (select id from suggestion_ids where ordinal = 2)),
  array['sourcing.analysis_suggestion_dismissed', 'sourcing.analysis_suggestion_restored'],
  'a dismissal and its undo are each audited once'
);

reset role;
set local role provena_web;

select is(
  (select outcome from private.set_sourcing_analysis_suggestion_status(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 2), 'applied',
    '00000000-0000-4000-8000-0000000222c5'
  )),
  'invalid_request',
  'the status door cannot mark a suggestion applied'
);

select is(
  (select outcome from private.set_sourcing_analysis_suggestion_status(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022299',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 2), 'dismissed',
    '00000000-0000-4000-8000-0000000222c6'
  )),
  'actor_forbidden',
  'the status door checks the active Member pair'
);

select is(
  (select outcome from private.set_sourcing_analysis_suggestion_status(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022232', '00000000-0000-4000-8000-000000022265',
    (select id from suggestion_ids where ordinal = 2), 'dismissed',
    '00000000-0000-4000-8000-0000000222c7'
  )),
  'suggestion_not_found',
  'the status door does not reach another Role''s suggestion'
);

select is(
  (select outcome from private.set_sourcing_analysis_suggestion_status(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022263',
    (select id from suggestion_ids where ordinal = 2), 'dismissed',
    '00000000-0000-4000-8000-0000000222c8'
  )),
  'thread_archived',
  'the status door refuses an archived thread'
);

-- The second suggestion applies onto the version the first one saved.
create temporary table second_apply on commit drop as
select applied.*
from private.apply_sourcing_analysis_suggestion(
  '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
  '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
  (select id from suggestion_ids where ordinal = 2),
  (select lock_version from strategy_before) + 1, (select version_id from first_apply),
  (select spec from apply_spec), 'Title: Growth, Account Executive', 'Requirement: selling',
  'Applied analysis suggestion 2: Add sales titles',
  '00000000-0000-4000-8000-0000000222d4'
) as applied;

grant select on second_apply to provena_migrator, provena_web;

select is(
  (select outcome || ':' || version_number::text from second_apply),
  'saved:3',
  'a second suggestion applies onto the version the first one saved'
);

reset role;
set local role provena_migrator;

select is(
  (select version_row.parent_version_id
    from app.strategy_versions as version_row
    where version_row.id = (select version_id from second_apply)),
  (select version_id from first_apply),
  'the second version is a child of the first'
);

select is(
  (
    select (suggestion.value ->> 'status') || ':' || coalesce(suggestion.value ->> 'appliedVersionNumber', 'none')
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000022211',
      '00000000-0000-4000-8000-000000022201',
      '00000000-0000-4000-8000-000000022231',
      '00000000-0000-4000-8000-000000022261'
    ) as loaded
    cross join lateral jsonb_array_elements(loaded.turns_json) as turn(value)
    cross join lateral jsonb_array_elements(turn.value #> '{analysis,suggestions}') as suggestion(value)
    where (suggestion.value ->> 'ordinal') = '1'
  ),
  'applied:2',
  'the workspace read reports an applied suggestion with its version number'
);

-- The Role Brain gate holds for an apply.
update app.role_brains
set latest_approved_version_id = null
where id = '00000000-0000-4000-8000-000000022241';

reset role;
set local role provena_web;

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 3),
    (select lock_version from strategy_before) + 2, (select version_id from second_apply),
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 3: Rank',
    '00000000-0000-4000-8000-0000000222d5'
  )),
  'role_brain_not_approved',
  'an apply needs an approved Role Brain'
);

select is(
  (select outcome from private.set_sourcing_analysis_suggestion_status(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 3), 'dismissed',
    '00000000-0000-4000-8000-0000000222ca'
  )),
  'role_brain_not_approved',
  'a dismissal needs an approved Role Brain too'
);

reset role;
set local role provena_migrator;

select is(
  (select status from app.sourcing_strategy_analysis_suggestions
    where id = (select id from suggestion_ids where ordinal = 3)),
  'pending',
  'an apply refused at the edit door leaves the suggestion pending'
);

-- An archived Role accepts no apply.
update app.roles
set status = 'archived'::app.role_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000022231';

reset role;
set local role provena_web;

select is(
  (select outcome from private.apply_sourcing_analysis_suggestion(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 3),
    (select lock_version from strategy_before) + 2, (select version_id from second_apply),
    (select spec from apply_spec), 'Filters', 'Criteria', 'Applied analysis suggestion 3: Rank',
    '00000000-0000-4000-8000-0000000222d6'
  )),
  'role_locked',
  'an archived Role accepts no apply'
);

select is(
  (select outcome from private.set_sourcing_analysis_suggestion_status(
    '00000000-0000-4000-8000-000000022211', '00000000-0000-4000-8000-000000022201',
    '00000000-0000-4000-8000-000000022231', '00000000-0000-4000-8000-000000022261',
    (select id from suggestion_ids where ordinal = 3), 'dismissed',
    '00000000-0000-4000-8000-0000000222c9'
  )),
  'role_locked',
  'an archived Role accepts no dismissal'
);

reset role;

select * from finish();
rollback;
