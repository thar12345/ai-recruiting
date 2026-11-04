-- F10 (PRO-260): agent tool `explore_values`. The widened progress-label
-- check constraint, the `exploring_values` progress label (no detail, exactly
-- like `previewing_people`), the unchanged worker-only fencing on
-- `record_sourcing_chat_turn_progress`, and prompt v6 as the sole active
-- prompt with v5 retired.
begin;

select plan(9);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260920120000'
      and revision.minimum_runtime_revision = '20260920110000'
      and revision.release_sha is null
  ),
  'the explore_values tool revision is additive over the preview-tool floor'
);

-- ---------------------------------------------------------------------------
-- record_sourcing_chat_turn_progress stays migrator-owned, definer,
-- worker-only after this migration's plain replace (same signature).
-- ---------------------------------------------------------------------------

select is(
  (
    select function_row.proname
      || ':' || pg_catalog.pg_get_userbyid(function_row.proowner)
      || ':' || function_row.prosecdef::text
      || ':' || pg_catalog.array_to_string(function_row.proconfig, ',')
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.record_sourcing_chat_turn_progress(uuid,uuid,text,text,integer,integer)'
    )
  ),
  'record_sourcing_chat_turn_progress:provena_migrator:true:search_path=""',
  'the progress door remains migrator-owned, definer, with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array['provena_worker']
    ) as role_names(role_name)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.record_sourcing_chat_turn_progress(uuid,uuid,text,text,integer,integer)',
      'EXECUTE'
    )
  ),
  1,
  'the worker runtime executes the progress door'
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
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.record_sourcing_chat_turn_progress(uuid,uuid,text,text,integer,integer)',
      'EXECUTE'
    )
  ),
  'no API, Auth, web or backup identity reaches the progress door'
);

-- ---------------------------------------------------------------------------
-- Fixture: one Role with an approved Role Brain, claimed for a chat turn
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000015201');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000015211',
  '00000000-0000-4000-8000-000000015201',
  'sourcing-chat-explore-fixture@example.com',
  'Sourcing Chat Explore CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000015221',
  'Sourcing Chat Explore Fixture',
  'sourcing-chat-explore-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000015211'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000015231',
  '00000000-0000-4000-8000-000000015221',
  'Founding Account Executive',
  'active',
  'America/New_York',
  '00000000-0000-4000-8000-000000015211'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000015241',
  '00000000-0000-4000-8000-000000015231'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000015251',
  '00000000-0000-4000-8000-000000015241',
  1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-chat-explore-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000015211'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000015251',
  latest_approved_version_id = '00000000-0000-4000-8000-000000015251'
where id = '00000000-0000-4000-8000-000000015241';

-- PRO-326: a thread exists before its first turn, so the Role opens with one
-- blank thread (no versions yet).
insert into app.strategies (role_id)
values ('00000000-0000-4000-8000-000000015231');

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text, ordinal,
  origin_kind, created_by_member_id, evidence_exemption_reason
)
values (
  '00000000-0000-4000-8000-000000015261',
  '00000000-0000-4000-8000-000000015251',
  'must_have:sourcing-chat-explore-fixture',
  'must_have',
  'Founding sales experience',
  0,
  'human_authored',
  '00000000-0000-4000-8000-000000015211',
  'Synthetic fixture evidence.'
);

create temporary table explore_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000015211',
  '00000000-0000-4000-8000-000000015201',
  '00000000-0000-4000-8000-000000015231',
  'Find founding AEs',
  'sourcing-chat-explore-turn-a',
  '00000000-0000-4000-8000-0000000152f1'
) as created;

create temporary table explore_turn_claim on commit drop as
select claimed.*
from explore_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

-- ---------------------------------------------------------------------------
-- record_sourcing_chat_turn_progress: the exploring_values label
-- ---------------------------------------------------------------------------

select throws_ok(
  $$
    select outcome
    from private.record_sourcing_chat_turn_progress(
      (select job_id from explore_turn_claim limit 1),
      (select claim_token from explore_turn_claim limit 1),
      'exploring_values', 'not-allowed', 1, 0
    )
  $$,
  '22023',
  null,
  'exploring_values carrying a detail is refused'
);

select is(
  (
    select progress.outcome
    from explore_turn_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_progress(
      claimed.job_id, claimed.claim_token, 'exploring_values', null, 1, 0
    ) as progress
    limit 1
  ),
  'recorded',
  'a valid exploring_values progress write (no detail) is recorded'
);

select is(
  (
    select turn_row.progress_label || ':' || (turn_row.progress_detail is null)::text
    from explore_turn_claim as claimed
    join app.sourcing_chat_turns as turn_row on turn_row.id = claimed.turn_id
  ),
  'exploring_values:true',
  'the turn stores the exploring_values label with no detail'
);

-- ---------------------------------------------------------------------------
-- Prompt v7 is the active prompt (F11 retires v6 over this migration's own
-- v6); v5 stays retired.
-- ---------------------------------------------------------------------------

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
    where prompt_row.id = 'c7000000-0000-4000-8000-000000000005'
      and prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 5
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v5 prompt is retired rather than deleted'
);

select * from finish();

reset role;

rollback;
