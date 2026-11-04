-- F12 (PRO-262): agent tool `web_search`. The reshaped `complete_sourcing_chat_turn`
-- door (ownership, grants, fencing), the `web_sources_json` bounds (an unsafe
-- url, an oversized title, more than ten sources are all refused), the
-- unchanged worker-only fencing on `record_sourcing_chat_turn_progress`
-- (this tool needs no new progress label or admission endpoint),
-- `load_sourcing_workspace`'s new `webSources` projection, and prompt v8 as
-- the sole active prompt with v7 retired.
begin;

select plan(12);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260920140000'
      and revision.minimum_runtime_revision = '20260920130000'
      and revision.release_sha is null
  ),
  'the web_search tool revision is additive over the find-companies-tool floor'
);

-- ---------------------------------------------------------------------------
-- complete_sourcing_chat_turn (reshaped for its 14th parameter) is
-- migrator-owned, definer, worker-only
-- ---------------------------------------------------------------------------

select is(
  (
    select function_row.proname
      || ':' || pg_catalog.pg_get_userbyid(function_row.proowner)
      || ':' || function_row.prosecdef::text
      || ':' || pg_catalog.array_to_string(function_row.proconfig, ',')
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
        || 'text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb)'
    )
  ),
  'complete_sourcing_chat_turn:provena_migrator:true:search_path=""',
  'the completion door remains migrator-owned, definer, with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array['provena_worker']
    ) as role_names(role_name)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
        || 'text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb)',
      'EXECUTE'
    )
  ),
  1,
  'the worker runtime executes the completion door'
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
      'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
        || 'text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb)',
      'EXECUTE'
    )
  ),
  'no API, Auth, web or backup identity reaches the completion door'
);

-- ---------------------------------------------------------------------------
-- Fixture: one Role with an approved Role Brain, claimed for a chat turn
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000015401');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000015411',
  '00000000-0000-4000-8000-000000015401',
  'sourcing-chat-web-search-fixture@example.com',
  'Sourcing Chat Web Search CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000015421',
  'Sourcing Chat Web Search Fixture',
  'sourcing-chat-web-search-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000015411'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000015431',
  '00000000-0000-4000-8000-000000015421',
  'Founding Account Executive',
  'active',
  'America/New_York',
  '00000000-0000-4000-8000-000000015411'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000015441',
  '00000000-0000-4000-8000-000000015431'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000015451',
  '00000000-0000-4000-8000-000000015441',
  1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-chat-web-search-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000015411'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000015451',
  latest_approved_version_id = '00000000-0000-4000-8000-000000015451'
where id = '00000000-0000-4000-8000-000000015441';

-- PRO-326: a thread exists before its first turn, so the Role opens with one
-- blank thread (no versions yet).
insert into app.strategies (role_id)
values ('00000000-0000-4000-8000-000000015431');

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text, ordinal,
  origin_kind, created_by_member_id, evidence_exemption_reason
)
values (
  '00000000-0000-4000-8000-000000015461',
  '00000000-0000-4000-8000-000000015451',
  'must_have:sourcing-chat-web-search-fixture',
  'must_have',
  'Founding sales experience',
  0,
  'human_authored',
  '00000000-0000-4000-8000-000000015411',
  'Synthetic fixture evidence.'
);

create temporary table web_search_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000015411',
  '00000000-0000-4000-8000-000000015401',
  '00000000-0000-4000-8000-000000015431',
  'Find engineers at this year''s YC batch companies',
  'sourcing-chat-web-search-turn-a',
  '00000000-0000-4000-8000-0000000154f1'
) as created;

create temporary table web_search_turn_claim on commit drop as
select claimed.*
from web_search_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

-- ---------------------------------------------------------------------------
-- complete_sourcing_chat_turn: web_sources_json bounds
-- ---------------------------------------------------------------------------

select throws_ok(
  $$
    select refused.outcome
    from web_search_turn_claim as claimed
    cross join lateral private.complete_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id, claimed.claim_token, null::jsonb,
      'Which YC batch did you mean?', null::text, null::text, '[]'::jsonb,
      '{}'::jsonb, 10, 5, 0, null::jsonb,
      '[{"url":"http://ycombinator.com/w21","title":null}]'::jsonb
    ) as refused
  $$,
  '22023',
  null,
  'a non-https consulted url is refused'
);

select throws_ok(
  $$
    select refused.outcome
    from web_search_turn_claim as claimed
    cross join lateral private.complete_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id, claimed.claim_token, null::jsonb,
      'Which YC batch did you mean?', null::text, null::text, '[]'::jsonb,
      '{}'::jsonb, 10, 5, 0, null::jsonb,
      (
        select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'url', 'https://www.ycombinator.com/companies?batch=W21',
          'title', pg_catalog.repeat('a', 301)
        ))
      )
    ) as refused
  $$,
  '22023',
  null,
  'a consulted source title over 300 characters is refused'
);

select throws_ok(
  $$
    select refused.outcome
    from web_search_turn_claim as claimed
    cross join lateral private.complete_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id, claimed.claim_token, null::jsonb,
      'Which YC batch did you mean?', null::text, null::text, '[]'::jsonb,
      '{}'::jsonb, 10, 5, 0, null::jsonb,
      (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'url', 'https://example.com/' || series.value::text, 'title', null
        ))
        from pg_catalog.generate_series(1, 11) as series(value)
      )
    ) as refused
  $$,
  '22023',
  null,
  'more than ten consulted sources is refused'
);

-- ---------------------------------------------------------------------------
-- A within-bounds set of consulted sources is accepted and persisted, even
-- alongside a null spec (a clarifying question): a consulted source is
-- independent evidence about what the agent looked at, not a claim about a
-- saved spec.
-- ---------------------------------------------------------------------------

select is(
  (
    select completed.outcome
    from web_search_turn_claim as claimed
    cross join lateral private.complete_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id, claimed.claim_token, null::jsonb,
      'I searched the web for the YC batch list; which year did you mean?',
      null::text, null::text, '[]'::jsonb, '{}'::jsonb, 10, 5, 0, null::jsonb,
      '[{"url":"https://www.ycombinator.com/companies?batch=W21","title":"YC W21 batch"},{"url":"https://en.wikipedia.org/wiki/Y_Combinator","title":null}]'::jsonb
    ) as completed
    limit 1
  ),
  'unchanged',
  'a within-bounds web_sources array alongside a null spec is accepted'
);

select is(
  (
    select turn_row.web_sources_json
    from web_search_turn_claim as claimed
    join app.sourcing_chat_turns as turn_row on turn_row.id = claimed.turn_id
  ),
  '[{"url":"https://www.ycombinator.com/companies?batch=W21","title":"YC W21 batch"},{"url":"https://en.wikipedia.org/wiki/Y_Combinator","title":null}]'::jsonb,
  'the turn stores the exact consulted web sources'
);

select is(
  (
    select turn_element -> 'webSources'
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000015411',
      '00000000-0000-4000-8000-000000015401',
      '00000000-0000-4000-8000-000000015431'
    ) as workspace,
    lateral pg_catalog.jsonb_array_elements(workspace.turns_json) as turn_element
    where turn_element ->> 'id' = (
      select claimed.turn_id::text from web_search_turn_claim as claimed limit 1
    )
  ),
  '[{"url":"https://www.ycombinator.com/companies?batch=W21","title":"YC W21 batch"},{"url":"https://en.wikipedia.org/wiki/Y_Combinator","title":null}]'::jsonb,
  'load_sourcing_workspace projects the completed turn''s consulted web sources'
);

-- ---------------------------------------------------------------------------
-- Prompt v8 is the sole active prompt, v7 retired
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
    where prompt_row.id = 'c7000000-0000-4000-8000-000000000007'
      and prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 7
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v7 prompt is retired rather than deleted'
);

select * from finish();

reset role;

rollback;
