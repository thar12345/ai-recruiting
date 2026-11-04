-- F4: the real sourcing chat agent's database contract. Assumptions,
-- `ai_run_sources`, recent-turn memory, the retired-then-activated prompt v2,
-- and a null-spec clarifying question that appends nothing.
begin;

select plan(42);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260918010000'
      and revision.minimum_runtime_revision = '20260917042941'
      and revision.release_sha is null
  ),
  'the sourcing chat agent revision is additive over the strategy/sourcing lane removal floor'
);

-- ---------------------------------------------------------------------------
-- The two doors this migration drops and recreates
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(
      function_row.proname
      || ':' || pg_catalog.pg_get_userbyid(function_row.proowner)
      || ':' || function_row.prosecdef::text
      || ':' || pg_catalog.array_to_string(function_row.proconfig, ',')
      order by function_row.proname
    )
    from pg_catalog.pg_proc as function_row
    where function_row.oid in (
      pg_catalog.to_regprocedure('private.claim_sourcing_chat_turn(uuid)'),
      pg_catalog.to_regprocedure(
        'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
        || 'text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb)'
      )
    )
  ),
  array[
    'claim_sourcing_chat_turn:provena_migrator:true:search_path=""',
    'complete_sourcing_chat_turn:provena_migrator:true:search_path=""'
  ]::text[],
  'the reshaped claim and completion doors are migrator-owned, definer, with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.claim_sourcing_chat_turn(uuid)',
        'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
          || 'text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_worker', signatures.signature, 'EXECUTE'
    )
  ),
  2,
  'the worker runtime executes both reshaped doors'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_web', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.claim_sourcing_chat_turn(uuid)',
        'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
          || 'text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, web or backup identity reaches either reshaped worker door'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
      || 'text,jsonb,integer,integer,integer)'
    )
  ),
  0,
  'the eleven-argument F3 completion signature no longer resolves'
);

-- ---------------------------------------------------------------------------
select is(
  (select count(*) from app.ai_prompt_versions where capability = 'sourcing_chat_turn'
    and version_number = 19 and retired_at is not null),
  1::bigint,
  'the v19 prompt is retired rather than deleted'
);

select is(
  (select count(*) from app.ai_prompt_versions where capability = 'sourcing_chat_turn'
    and version_number = 20 and retired_at is not null),
  1::bigint,
  'the v20 prompt is retired rather than deleted'
);

select is(
  (select count(*) from app.ai_prompt_versions where capability = 'sourcing_chat_turn'
    and version_number = 21 and retired_at is not null),
  1::bigint,
  'the v21 prompt is retired rather than deleted'
);

select is(
  (select count(*) from app.ai_prompt_versions where capability = 'sourcing_chat_turn'
    and version_number = 22 and retired_at is not null),
  1::bigint,
  'the v22 prompt is retired rather than deleted'
);

select is(
  (select count(*) from app.ai_prompt_versions where capability = 'sourcing_chat_turn'
    and version_number = 23 and retired_at is not null),
  1::bigint,
  'the v23 prompt is retired rather than deleted'
);

-- Prompt v1 retired, v2 activated exactly once, then retired by F7's v3
-- (20260919120000)
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.count(*)::integer
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ),
  1,
  'exactly one sourcing chat turn prompt is active'
);

select is(
  (
    select prompt_row.version_number::text || ':' || prompt_row.provider
      || ':' || prompt_row.model_default
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ),
  -- S7 (PRO-306) retires v12 and activates v13 (the output schema OpenAI
  -- strict mode accepts), then retires v13 and activates v14 (a non-empty
  -- pool in the schema and one sentence in the template); T1 (PRO-308)
  -- retires v14 and activates the schema-only v15; T7 (PRO-314) retires v15
  -- and activates the teaching v16; M1 (PRO-316) retires v16 and activates
  -- the schema-only v17; M4 (PRO-319) retires v17 and activates the teaching
  -- v18; M7 (PRO-322) retires v18 and activates v19; v20 corrects the
  -- judgement signal schema; v21 routes a named place to a pool filter;
  -- v22 adds a job-fit judgement requirement for a type-of-job search; v23
  -- lets code narrow the pool by a named employer; v24 answers in the search-provider envelope;
  -- v25 warns when a requirement may leave people unconfirmed; v26 names the
  -- cut job description.
  '26:openai:gpt-6-sol',
  'the active prompt is version 26 on the reviewed provider and model'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 24
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v24 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 25
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v25 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 5
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v5 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 12
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v12 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 13
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v13 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 14
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v14 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 15
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v15 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 16
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v16 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 17
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v17 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 18
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v18 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 2
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v2 prompt is retired rather than deleted'
);

select ok(
  exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.id = 'c7000000-0000-4000-8000-000000000001'
      and prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 1
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the F3 placeholder v1 prompt is retired rather than deleted'
);

select ok(
  (
    select prompt_row.output_schema_json -> 'required' ? 'assumptions'
      and (prompt_row.output_schema_json -> 'properties' -> 'spec' -> 'anyOf') is not null
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 2
  ),
  'the v2 schema requires assumptions and allows a null spec'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one Role with an approved Role Brain and a researched Company Brain
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000014901');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000014911',
  '00000000-0000-4000-8000-000000014901',
  'sourcing-chat-agent-fixture@example.com',
  'Sourcing Chat Agent CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000014921',
  'Sourcing Chat Agent Fixture',
  'sourcing-chat-agent-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000014911'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000014931',
  '00000000-0000-4000-8000-000000014921',
  'Founding Account Executive',
  'active',
  'America/New_York',
  '00000000-0000-4000-8000-000000014911'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000014941',
  '00000000-0000-4000-8000-000000014931'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000014951',
  '00000000-0000-4000-8000-000000014941',
  1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-chat-agent-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000014911'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000014951',
  latest_approved_version_id = '00000000-0000-4000-8000-000000014951'
where id = '00000000-0000-4000-8000-000000014941';

-- PRO-326: a thread exists before its first turn, so the Role opens with one
-- blank thread (no versions yet).
insert into app.strategies (role_id)
values ('00000000-0000-4000-8000-000000014931');

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text, ordinal,
  origin_kind, created_by_member_id, evidence_exemption_reason
)
values (
  '00000000-0000-4000-8000-000000014961',
  '00000000-0000-4000-8000-000000014951',
  'must_have:sourcing-chat-agent-fixture',
  'must_have',
  'Founding sales experience',
  0,
  'human_authored',
  '00000000-0000-4000-8000-000000014911',
  'Synthetic fixture evidence.'
);

insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000014942',
  '00000000-0000-4000-8000-000000014921'
);

insert into app.company_brain_versions (
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000014952',
  '00000000-0000-4000-8000-000000014942',
  1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-chat-agent-fixture-company-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000014911'
);

update app.company_brains
set current_version_id = '00000000-0000-4000-8000-000000014952'
where id = '00000000-0000-4000-8000-000000014942';

insert into app.company_brain_items (
  id, company_brain_version_id, section, display_text, ordinal
)
values (
  '00000000-0000-4000-8000-000000014962',
  '00000000-0000-4000-8000-000000014952',
  'what_they_do',
  'Sourcing Chat Agent Fixture sells recruiting software.',
  0
);

-- ---------------------------------------------------------------------------
-- First turn: a null-spec clarifying question appends no version or root
-- ---------------------------------------------------------------------------

create temporary table first_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000014911',
  '00000000-0000-4000-8000-000000014901',
  '00000000-0000-4000-8000-000000014931',
  'Find people',
  'sourcing-chat-agent-first-turn',
  '00000000-0000-4000-8000-0000000149f1'
) as created;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.ai_run_sources as source_row
    join first_turn_request as created on created.ai_run_id = source_row.ai_run_id
    where source_row.source_type = 'role_brain_version'
      and source_row.source_id = '00000000-0000-4000-8000-000000014951'
      and source_row.content_checksum = 'sourcing-chat-agent-fixture-checksum'
  ),
  1,
  'the request records the exact Role Brain version and checksum as an AI run source'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.ai_run_sources as source_row
    join first_turn_request as created on created.ai_run_id = source_row.ai_run_id
    where source_row.source_type = 'company_brain_version'
      and source_row.source_id = '00000000-0000-4000-8000-000000014952'
  ),
  1,
  'the request records the current Company Brain version as an AI run source too'
);

create temporary table first_turn_claim on commit drop as
select claimed.*
from first_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (select claimed.schema_version::text from first_turn_claim as claimed limit 1),
  '6',
  'the claim reports schema version 6'
);

select is(
  (select claimed.reasoning_effort from first_turn_claim as claimed limit 1),
  'medium',
  'the claim carries prompt v9''s reasoning effort'
);

select is(
  (select claimed.recent_turns_json::text from first_turn_claim as claimed limit 1),
  '[]',
  'the first turn has no prior succeeded turns to remember'
);

create temporary table first_turn_completion on commit drop as
select completed.*
from first_turn_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  null::jsonb,
  'Should this include contractors, or full-time only?',
  null::text, null::text,
  '["The request did not say whether contractors count."]'::jsonb,
  '{"reply":"ok","assumptions":[],"spec":null}'::jsonb,
  10, 5, 0, null::jsonb, '[]'::jsonb
) as completed
limit 1;

select is(
  (select completed.outcome from first_turn_completion as completed),
  'unchanged',
  'a null spec settles as unchanged, exactly like a byte-identical one'
);

select is(
  (
    select pg_catalog.count(distinct strategy_row.id)::text
      || ':' || pg_catalog.count(version_row.id)::text
    from app.strategies as strategy_row
    left join app.strategy_versions as version_row
      on version_row.strategy_id = strategy_row.id
    where strategy_row.role_id = '00000000-0000-4000-8000-000000014931'
  ),
  '1:0',
  'a first turn that only asks a question adds no version and no second thread'
);

select is(
  (
    select turn_row.status || ':' || turn_row.agent_reply
      || ':' || turn_row.assumptions_json::text
      || ':' || (turn_row.result_version_id is null)::text
    from first_turn_request as created
    join app.sourcing_chat_turns as turn_row on turn_row.id = created.turn_id
  ),
  'succeeded:Should this include contractors, or full-time only?'
  || ':["The request did not say whether contractors count."]:true',
  'the turn stores the clarifying reply and its assumption with no result version'
);

-- Every turn in this file is written inside one pgTAP transaction, so
-- `transaction_timestamp()` gives them all the same `created_at`. Backdate
-- each settled turn here, as the migrator, exactly as `139_sourcing_chat_turns`
-- does, so the recent-turn ordering below reflects insertion order rather
-- than an incidental UUID tiebreak.
update app.sourcing_chat_turns as turn_row
set created_at = pg_catalog.transaction_timestamp() - interval '30 seconds'
from first_turn_request as created
where turn_row.id = created.turn_id;

-- ---------------------------------------------------------------------------
-- Second turn: a real spec creates the strategy root and its first version
-- ---------------------------------------------------------------------------

create temporary table second_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000014911',
  '00000000-0000-4000-8000-000000014901',
  '00000000-0000-4000-8000-000000014931',
  'Founding AEs, full-time only',
  'sourcing-chat-agent-second-turn',
  '00000000-0000-4000-8000-0000000149f2'
) as created;

create temporary table second_turn_claim on commit drop as
select claimed.*
from second_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (select claimed.recent_turns_json from second_turn_claim as claimed limit 1),
  (
    select pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'memberMessage', 'Find people',
        'agentReply', 'Should this include contractors, or full-time only?',
        'questions', null::jsonb,
        'answers', null::jsonb
      )
    )
  ),
  'the second turn remembers the first succeeded turn''s message and reply'
);

create temporary table second_turn_completion on commit drop as
select completed.*
from second_turn_claim as claimed
cross join lateral private.complete_sourcing_chat_turn(
  claimed.job_id, claimed.ai_run_id, claimed.claim_token,
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
  'I set up a search for founding account executives.',
  'Current title includes Founding Account Executive',
  'No ranking criteria yet.',
  '["Assumed full-time excludes contractors."]'::jsonb,
  '{"reply":"ok"}'::jsonb,
  40, 20, 0, null::jsonb, '[]'::jsonb
) as completed
limit 1;

select is(
  (select completed.outcome from second_turn_completion as completed),
  'completed',
  'a real spec on a blank thread appends version one to it'
);

select is(
  (
    select loaded.turns_json -> 1 -> 'assumptions'
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000014911',
      '00000000-0000-4000-8000-000000014901',
      '00000000-0000-4000-8000-000000014931'
    ) as loaded
  ),
  '["Assumed full-time excludes contractors."]'::jsonb,
  'the workspace read carries the second turn''s assumptions'
);

select is(
  (
    select loaded.turns_json -> 0 -> 'assumptions'
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000014911',
      '00000000-0000-4000-8000-000000014901',
      '00000000-0000-4000-8000-000000014931'
    ) as loaded
  ),
  '["The request did not say whether contractors count."]'::jsonb,
  'the workspace read carries the first turn''s assumption too, oldest first'
);

-- Backdated less than the first turn, so both remain strictly ordered ahead
-- of the third turn requested below, which keeps this transaction's shared
-- `transaction_timestamp()` for its own `created_at`.
update app.sourcing_chat_turns as turn_row
set created_at = pg_catalog.transaction_timestamp() - interval '20 seconds'
from second_turn_request as created
where turn_row.id = created.turn_id;

-- ---------------------------------------------------------------------------
-- A failed turn is never remembered as a recent turn
-- ---------------------------------------------------------------------------

create temporary table failing_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000014911',
  '00000000-0000-4000-8000-000000014901',
  '00000000-0000-4000-8000-000000014931',
  'This one will fail on purpose',
  'sourcing-chat-agent-failing-turn',
  '00000000-0000-4000-8000-0000000149f3'
) as created;

create temporary table failing_turn_claim on commit drop as
select claimed.*
from failing_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select private.fail_sourcing_chat_turn(
  (select claimed.job_id from failing_turn_claim as claimed limit 1),
  (select claimed.ai_run_id from failing_turn_claim as claimed limit 1),
  (select claimed.claim_token from failing_turn_claim as claimed limit 1),
  'provider_refused', false
);

insert into app.company_brain_versions (
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id, parent_version_id
)
select
  '00000000-0000-4000-8000-000000014953',
  '00000000-0000-4000-8000-000000014942',
  2, 'human_edit'::app.brain_version_source, 3,
  pg_catalog.repeat('c', 64),
  pg_catalog.jsonb_object_agg(section_name, pg_catalog.jsonb_build_object(
    'coverage', 'supported', 'provenance', 'cpl_edited',
    'researched_at', null, 'human_edit_reason', 'Synthetic sourcing compatibility fixture'
  )),
  '00000000-0000-4000-8000-000000014911',
  '00000000-0000-4000-8000-000000014952'
from pg_catalog.unnest(array[
  'what_they_do', 'customers_and_business_model', 'competitor',
  'technology_and_engineering', 'stage_and_funding', 'growth_and_momentum',
  'founders_and_team', 'selling_point', 'talent_source'
]) as section_name;

insert into app.company_brain_items (
  company_brain_version_id, section, display_text, ordinal,
  stable_key, origin_kind, created_by_member_id
)
select version_row.id, section_row.key,
  'Synthetic ' || section_row.key || ' fact ' || item_ordinal::text,
  item_ordinal, section_row.key || ':sourcing-' || item_ordinal::text,
  'human_authored', '00000000-0000-4000-8000-000000014911'
from app.company_brain_versions as version_row
cross join lateral pg_catalog.jsonb_each(version_row.section_coverage_json) as section_row
cross join pg_catalog.generate_series(0, 1) as item_ordinal
where version_row.id = '00000000-0000-4000-8000-000000014953';

update app.company_brains
set current_version_id = '00000000-0000-4000-8000-000000014953'
where id = '00000000-0000-4000-8000-000000014942';

create temporary table third_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000014911',
  '00000000-0000-4000-8000-000000014901',
  '00000000-0000-4000-8000-000000014931',
  'Add a ranking signal',
  'sourcing-chat-agent-third-turn',
  '00000000-0000-4000-8000-0000000149f4'
) as created;

create temporary table third_turn_claim on commit drop as
select claimed.*
from third_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (
    select pg_catalog.jsonb_array_length(claimed.recent_turns_json)
    from third_turn_claim as claimed
    limit 1
  ),
  2,
  'the failed turn is excluded: only the two succeeded turns are remembered'
);

select is(
  (
    select claimed.recent_turns_json
    from third_turn_claim as claimed
    limit 1
  ),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'memberMessage', 'Find people',
      'agentReply', 'Should this include contractors, or full-time only?',
      'questions', null::jsonb,
      'answers', null::jsonb
    ),
    pg_catalog.jsonb_build_object(
      'memberMessage', 'Founding AEs, full-time only',
      'agentReply', 'I set up a search for founding account executives.',
      'questions', null::jsonb,
      'answers', null::jsonb
    )
  ),
  'the remembered turns are exactly the two succeeded ones, oldest first'
);

select is(
  (select pg_catalog.count(*)::integer from third_turn_claim
   where source_kind = 'company_brain'),
  18,
  'sourcing receives both bullets from every section of the current nine-section Brain'
);

select is(
  (select pg_catalog.count(*)::integer from third_turn_claim
   where source_kind = 'role_brain' and source_section = 'must_have'
     and source_text = 'Founding sales experience'),
  1,
  'richer Company Brain context leaves the Role Brain source unchanged'
);

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_run_sources as source_row
   join third_turn_request as created on created.ai_run_id = source_row.ai_run_id
   where source_row.source_type = 'company_brain_version'
     and source_row.source_id = '00000000-0000-4000-8000-000000014953'
     and source_row.content_checksum = pg_catalog.repeat('c', 64)),
  1,
  'the sourcing turn pins the new nine-section version and its checksum'
);

select * from finish();

reset role;

rollback;
