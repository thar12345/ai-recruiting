-- S4 (PRO-304): bundled clarifying questions, a Member's resolved answers to
-- them, and a checklist estimate persisted beside the saved spec.
-- `request_sourcing_chat_turn`'s 8-arg overload resolving an answer against
-- the Role's exact newest question turn, `claim_sourcing_chat_turn` carrying
-- `answers_json`/`base_version_estimated` and widened `recent_turns_json`,
-- `complete_sourcing_chat_turn`'s 16-arg overload's `p_questions`/`p_estimate`
-- mutual-exclusivity rules, the `estimating` progress label,
-- `company_facts_claim_job` admitting a chat job for a snapshot fetch but
-- `reserve_company_fact_fetches` still refusing a history fetch with no run
-- id, `load_sourcing_workspace`'s `latest_estimate_json`, and the 14-arg
-- rolling-compatibility completion wrapper.
begin;

select plan(26);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260928010000'
      and revision.minimum_runtime_revision = '20260928010000'
      and revision.release_sha is null
  ),
  'the questions/estimate revision pins the runtime floor to itself'
);

select is(
  (
    select prompt_row.version_number::text
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ),
  -- S6 (PRO-305) retires v11 and activates v12; S7 (PRO-306) retires v12 and
  -- activates v13, then retires v13 and activates v14; T1 (PRO-308) retires
  -- v14 and activates the schema-only v15; T7 (PRO-314) retires v15 and
  -- activates the teaching v16; M1 (PRO-316) retires v16 and activates the
  -- schema-only v17; M4 (PRO-319) retires v17 and activates the teaching v18;
  -- M7 (PRO-322) retires v18 and activates v19; v20 corrects the judgement
  -- signal schema; v21 routes a named place to a pool filter; v22 adds a
  -- job-fit judgement requirement for a type-of-job search; v23 lets code
  -- narrow the pool by a named employer; v24 answers in the search-provider
  -- envelope; v25 warns when a requirement may leave people unconfirmed; v26 sends a
  -- smaller input once a persona exists.
  '26',
  'prompt v26 is the sole active sourcing chat turn prompt'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one Role with an approved Role Brain
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000017701');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000017711',
  '00000000-0000-4000-8000-000000017701',
  'sourcing-chat-questions-fixture@example.com',
  'Sourcing Chat Questions CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000017721',
  'Sourcing Chat Questions Fixture',
  'sourcing-chat-questions-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000017711'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000017731',
  '00000000-0000-4000-8000-000000017721',
  'Founding Account Executive',
  'active',
  'America/New_York',
  '00000000-0000-4000-8000-000000017711'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000017741',
  '00000000-0000-4000-8000-000000017731'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000017751',
  '00000000-0000-4000-8000-000000017741',
  1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-chat-questions-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000017711'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000017751',
  latest_approved_version_id = '00000000-0000-4000-8000-000000017751'
where id = '00000000-0000-4000-8000-000000017741';

-- PRO-326: a thread exists before its first turn, so the Role opens with one
-- blank thread (no versions yet).
insert into app.strategies (role_id)
values ('00000000-0000-4000-8000-000000017731');

-- ---------------------------------------------------------------------------
-- Turn 1: an ordinary message the agent answers with a question bundle
-- ---------------------------------------------------------------------------

create temporary table first_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000017711',
  '00000000-0000-4000-8000-000000017701',
  '00000000-0000-4000-8000-000000017731',
  'Find founding account executives',
  'sourcing-chat-questions-first-turn',
  '00000000-0000-4000-8000-0000000177f1'
) as created;

create temporary table first_turn_claim on commit drop as
select claimed.*
from first_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (select claimed.answers_json from first_turn_claim as claimed limit 1),
  null::jsonb,
  'a first, ordinary message carries no answers to resolve'
);

select is(
  (select claimed.base_version_estimated::text from first_turn_claim as claimed limit 1),
  'false',
  'a first turn with no base version was never estimated'
);

select throws_ok(
  format(
    $$
      select private.complete_sourcing_chat_turn(
        %L::uuid, %L::uuid, %L::uuid,
        '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
        'I set up a search.', 'No filters selected.', 'No ranking criteria yet.',
        '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
        '[{"id":"employer-type","prompt":"Startup or enterprise?","options":[{"id":"startup","label":"Startup"},{"id":"enterprise","label":"Enterprise"}],"defaultOptionId":"startup"}]'::jsonb,
        null::jsonb
      )
    $$,
    (select claimed.job_id from first_turn_claim as claimed limit 1),
    (select claimed.ai_run_id from first_turn_claim as claimed limit 1),
    (select claimed.claim_token from first_turn_claim as claimed limit 1)
  ),
  '22023',
  'Sourcing chat turn completion input is invalid.',
  'a question bundle is refused alongside a non-null spec'
);

create temporary table first_turn_completion on commit drop as
select completed.*
from first_turn_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  null::jsonb, 'Startup or enterprise headcount?', null::text, null::text,
  '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
  '[{"id":"employer-type","prompt":"Startup or enterprise?","options":[{"id":"startup","label":"Startup"},{"id":"enterprise","label":"Enterprise"}],"defaultOptionId":"startup"}]'::jsonb,
  null::jsonb
) as completed
limit 1;

select is(
  (select completed.outcome from first_turn_completion as completed),
  'unchanged',
  'a question bundle changes nothing on the strategy'
);

select is(
  (
    select turn_row.questions_json
    from first_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  '[{"id":"employer-type","prompt":"Startup or enterprise?","options":[{"id":"startup","label":"Startup"},{"id":"enterprise","label":"Enterprise"}],"defaultOptionId":"startup"}]'::jsonb,
  'the first turn stores the exact question bundle it asked'
);

-- Backdated so a later request unambiguously names this as the newest turn.
update app.sourcing_chat_turns as turn_row
set created_at = pg_catalog.transaction_timestamp() - interval '40 seconds'
from first_turn_request as created
where turn_row.id = created.turn_id;

-- ---------------------------------------------------------------------------
-- Turn 2: answering the bundle composes member_message and stores the
-- resolved answer shape; its own claim carries the answers back, and its
-- completion persists a checklist estimate
-- ---------------------------------------------------------------------------

create temporary table second_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000017711',
  '00000000-0000-4000-8000-000000017701',
  '00000000-0000-4000-8000-000000017731',
  null,
  'sourcing-chat-questions-second-turn',
  '00000000-0000-4000-8000-0000000177f2',
  (select created.turn_id from first_turn_request as created limit 1),
  '[{"questionId":"employer-type","optionId":"startup"}]'::jsonb
) as created;

select is(
  (select created.outcome from second_turn_request as created),
  'created',
  'answering the newest question turn creates a fresh turn'
);

select is(
  (
    select turn_row.member_message
    from second_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'Startup or enterprise?: Startup',
  'a blank message is composed from the stored prompt and chosen label'
);

select is(
  (
    select turn_row.answers_json
    from second_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  '[{"questionId":"employer-type","prompt":"Startup or enterprise?","optionId":"startup","label":"Startup","text":null}]'::jsonb,
  'the resolved answer stores prompt and label text alongside the identifiers'
);

create temporary table second_turn_claim on commit drop as
select claimed.*
from second_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (select claimed.answers_json from second_turn_claim as claimed limit 1),
  '[{"questionId":"employer-type","prompt":"Startup or enterprise?","optionId":"startup","label":"Startup","text":null}]'::jsonb,
  'the claim carries this turn''s own resolved answers back to the worker'
);

select is(
  (select claimed.recent_turns_json from second_turn_claim as claimed limit 1),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'memberMessage', 'Find founding account executives',
      'agentReply', 'Startup or enterprise headcount?',
      'questions', '[{"id":"employer-type","prompt":"Startup or enterprise?","options":[{"id":"startup","label":"Startup"},{"id":"enterprise","label":"Enterprise"}],"defaultOptionId":"startup"}]'::jsonb,
      'answers', null::jsonb
    )
  ),
  'the recent-turn memory carries the first turn''s own question bundle'
);

select throws_ok(
  format(
    $$
      select private.complete_sourcing_chat_turn(
        %L::uuid, %L::uuid, %L::uuid,
        null::jsonb, 'Another question?', null::text, null::text,
        '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
        '[{"id":"another","prompt":"Another question?","options":[{"id":"a","label":"A"},{"id":"b","label":"B"}],"defaultOptionId":"a"}]'::jsonb,
        null::jsonb
      )
    $$,
    (select claimed.job_id from second_turn_claim as claimed limit 1),
    (select claimed.ai_run_id from second_turn_claim as claimed limit 1),
    (select claimed.claim_token from second_turn_claim as claimed limit 1)
  ),
  '22023',
  'Sourcing chat turn completion input is invalid.',
  'a turn that itself answered a bundle cannot also present a fresh one'
);

create temporary table second_turn_completion on commit drop as
select completed.*
from second_turn_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  '{"kind":"checklist","filters":[],"ranking":[],"requirements":[],"definitions":[]}'::jsonb,
  'I set up a checklist search.', 'No filters selected.',
  'No requirements yet.', '[]'::jsonb, '{}'::jsonb, 40, 20, 0, null::jsonb,
  '[]'::jsonb, null::jsonb,
  '{"sampleSize":100,"matchCount":10,"nearMissCount":2,"totalCount":12,"totalCountRelation":"exact","scannedCount":100,"peopleCreditsMilli":3000,"companyCreditsMilli":0,"companyFacts":{"cached":0,"fetched":0,"needed":0,"unfetched":0},"requirementPassCounts":[],"projection":null}'::jsonb
) as completed
limit 1;

select is(
  (select completed.outcome from second_turn_completion as completed),
  'completed',
  'a checklist spec with an estimate completes normally'
);

select is(
  (
    select loaded.latest_estimate_json ->> 'matchCount'
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000017711',
      '00000000-0000-4000-8000-000000017701',
      '00000000-0000-4000-8000-000000017731'
    ) as loaded
  ),
  '10',
  'the workspace read carries the newest estimate whose turn produced the current version'
);

-- Backdate this turn too, so a still-later request is unambiguously newest.
update app.sourcing_chat_turns as turn_row
set created_at = pg_catalog.transaction_timestamp() - interval '30 seconds'
from second_turn_request as created
where turn_row.id = created.turn_id;

-- ---------------------------------------------------------------------------
-- Turn 3: an ordinary message the agent again answers with a fresh bundle,
-- exercising answers_invalid; turn 4 then supersedes it, exercising
-- question_turn_stale
-- ---------------------------------------------------------------------------

create temporary table third_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000017711',
  '00000000-0000-4000-8000-000000017701',
  '00000000-0000-4000-8000-000000017731',
  'Make it New York only',
  'sourcing-chat-questions-third-turn',
  '00000000-0000-4000-8000-0000000177f3'
) as created;

select is(
  (select created.outcome from third_turn_request as created),
  'created',
  'an ordinary third message is created once the second turn has succeeded'
);

create temporary table third_turn_claim on commit drop as
select claimed.*
from third_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

create temporary table third_turn_completion on commit drop as
select completed.*
from third_turn_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  null::jsonb, 'Which region within New York?', null::text, null::text,
  '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb, '[]'::jsonb,
  '[{"id":"region","prompt":"Which region within New York?","options":[{"id":"nyc","label":"New York City"},{"id":"upstate","label":"Upstate"}],"defaultOptionId":"nyc"}]'::jsonb,
  null::jsonb
) as completed
limit 1;

select is(
  (select completed.outcome from third_turn_completion as completed),
  'unchanged',
  'the third turn also asks a fresh question bundle instead of guessing'
);

update app.sourcing_chat_turns as turn_row
set created_at = pg_catalog.transaction_timestamp() - interval '20 seconds'
from third_turn_request as created
where turn_row.id = created.turn_id;

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000017711'::uuid,
      '00000000-0000-4000-8000-000000017701'::uuid,
      '00000000-0000-4000-8000-000000017731'::uuid,
      null::text, 'sourcing-chat-questions-bad-answer', pg_catalog.gen_random_uuid(),
      (select created.turn_id from third_turn_request as created limit 1),
      '[{"questionId":"region","optionId":"not-a-real-option"}]'::jsonb
    )
  ),
  'answers_invalid',
  'an answer naming an option the question never offered is refused'
);

create temporary table fourth_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000017711',
  '00000000-0000-4000-8000-000000017701',
  '00000000-0000-4000-8000-000000017731',
  'Add a location filter',
  'sourcing-chat-questions-fourth-turn',
  '00000000-0000-4000-8000-0000000177f4'
) as created;

select is(
  (select created.outcome from fourth_turn_request as created),
  'created',
  'an ordinary fourth message is created once the third turn has succeeded'
);

select is(
  (
    select outcome
    from private.request_sourcing_chat_turn(
      '00000000-0000-4000-8000-000000017711'::uuid,
      '00000000-0000-4000-8000-000000017701'::uuid,
      '00000000-0000-4000-8000-000000017731'::uuid,
      null::text, 'sourcing-chat-questions-stale-answer', pg_catalog.gen_random_uuid(),
      (select created.turn_id from third_turn_request as created limit 1),
      '[{"questionId":"region","optionId":"nyc"}]'::jsonb
    )
  ),
  'question_turn_stale',
  'answering a question turn that is no longer the Role''s newest is refused'
);

-- ---------------------------------------------------------------------------
-- The estimating progress label, company_facts_claim_job admitting a chat
-- job for a snapshot fetch, and reserve_company_fact_fetches still refusing
-- a history fetch with no run id
-- ---------------------------------------------------------------------------

create temporary table fourth_turn_claim on commit drop as
select claimed.*
from fourth_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (
    select outcome
    from private.record_sourcing_chat_turn_progress(
      (select claimed.job_id from fourth_turn_claim as claimed limit 1),
      (select claimed.claim_token from fourth_turn_claim as claimed limit 1),
      'estimating', null, 1, 3000
    )
  ),
  'recorded',
  'the estimating progress label is accepted'
);

select is(
  (
    select turn_row.progress_label
    from fourth_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'estimating',
  'the estimating write is reflected on the stored turn row'
);

select ok(
  (
    select (private.company_facts_claim_job(
      (select claimed.job_id from fourth_turn_claim as claimed limit 1),
      (select claimed.claim_token from fourth_turn_claim as claimed limit 1)
    )).id is not null
  ),
  'company_facts_claim_job admits a processing respond-sourcing-chat-v1 job'
);

select is(
  (
    select outcome
    from private.reserve_company_fact_fetches(
      (select claimed.job_id from fourth_turn_claim as claimed limit 1),
      (select claimed.claim_token from fourth_turn_claim as claimed limit 1),
      array[123456]::bigint[], 'snapshot', null::uuid
    )
    limit 1
  ),
  'reserve',
  'a chat job can reserve a company-facts snapshot fetch'
);

select throws_ok(
  format(
    $$
      select private.reserve_company_fact_fetches(
        %L::uuid, %L::uuid, array[123457]::bigint[], 'history', null::uuid
      )
    $$,
    (select claimed.job_id from fourth_turn_claim as claimed limit 1),
    (select claimed.claim_token from fourth_turn_claim as claimed limit 1)
  ),
  '22023',
  'Company facts reservation input is invalid.',
  'a chat job cannot reserve company-facts history, which needs a sourcing run id'
);

-- ---------------------------------------------------------------------------
-- The 14-arg rolling-compatibility completion wrapper still writes a version
-- ---------------------------------------------------------------------------

create temporary table fourth_turn_completion on commit drop as
select completed.*
from fourth_turn_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  '{"kind":"checklist","filters":[{"field":"current_location","mode":"include","values":["New York"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"requirements":[],"definitions":[]}'::jsonb,
  'Added a location filter.', 'Location includes New York.',
  'No requirements yet.', '[]'::jsonb, '{}'::jsonb, 12, 6, 0, null::jsonb,
  '[]'::jsonb
) as completed
limit 1;

select is(
  (select completed.outcome from fourth_turn_completion as completed),
  'completed',
  'the 14-arg rolling-compatibility completion wrapper still writes a version'
);

select * from finish();

reset role;

rollback;
