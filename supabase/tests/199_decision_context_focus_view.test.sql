-- PRO-370: the stored decision context accepts a third view, "focus", for the
-- Review step's Focus view. The validator keeps its signature and stays
-- unreachable from every runtime role; the stored vocabulary only grows.
begin;

select plan(15);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261012231252'
    and revision.minimum_runtime_revision = '20261012150000'
    and revision.release_sha is null),
  'the focus view revision keeps the previous runtime floor');

select has_function('private', 'review_decision_context_v1_valid', array['jsonb'],
  'the version 1 decision context validator keeps its signature');

select function_privs_are('private', 'review_decision_context_v1_valid', array['jsonb'],
  'provena_web', array[]::text[], 'the web runtime cannot call the validator');
select function_privs_are('private', 'review_decision_context_v1_valid', array['jsonb'],
  'provena_worker', array[]::text[], 'the worker runtime cannot call the validator');
select function_privs_are('private', 'review_decision_context_v1_valid', array['jsonb'],
  'provena_backup', array[]::text[], 'the backup role cannot call the validator');
select function_privs_are('private', 'review_decision_context_v1_valid', array['jsonb'],
  'authenticated', array[]::text[], 'the browser role cannot call the validator');
select function_privs_are('private', 'review_decision_context_v1_valid', array['jsonb'],
  'anon', array[]::text[], 'the anonymous role cannot call the validator');

-- The validator is callable by its owner only.
set local role provena_migrator;
\set k '{"schemaVersion":1,"band":"match","review":"all","tier":"all","score":"all","company":null,"view":"focus","page":2,"pageSize":25,"ordinalOnPage":3,"dwellMs":5321}'
select is(private.review_decision_context_valid(:'k'::jsonb), true,
  'a version 1 context from the focus view is valid');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"view":"table"}'::jsonb)), true,
  'the table view stays valid');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"view":"cards"}'::jsonb)), true,
  'the cards view stays valid');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"view":"grid"}'::jsonb)), false,
  'a view outside the vocabulary is still refused');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"view":"Focus"}'::jsonb)), false,
  'the view is matched exactly');
select is(private.review_decision_context_valid((:'k'::jsonb || '{"view":null}'::jsonb)), false,
  'a null view is refused');
select is(private.review_decision_context_valid(
  (:'k'::jsonb || '{"schemaVersion":2,"firstReasonCode":null,"dialogOpenMs":1200}'::jsonb)), true,
  'a version 2 context from the focus view is valid');
select is(private.review_decision_context_valid(
  (:'k'::jsonb || '{"schemaVersion":2,"firstReasonCode":null,"dialogOpenMs":1200,"view":"grid"}'::jsonb)), false,
  'a version 2 context with an unknown view is refused');

reset role;

select * from finish();
rollback;
