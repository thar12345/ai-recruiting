-- F9 (PRO-259): agent tool `preview_people`. The reshaped worker-only doors --
-- crediting progress and persisting a kept preview on completion -- their
-- grants, fencing, the `previewing_people` progress label, monotonic
-- `credits_used_milli` (including surviving a failed turn), the widened gate
-- endpoint set (`search`), `preview_json` bounds, `load_sourcing_workspace`'s
-- new `preview` projection, and prompt v5 as the sole active prompt.
begin;

select plan(24);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260920110000'
      and revision.minimum_runtime_revision = '20260920010000'
      and revision.release_sha is null
  ),
  'the preview_people tool revision is additive over the scoped Sending floor'
);

-- ---------------------------------------------------------------------------
-- The two reshaped doors are migrator-owned, definer, worker-only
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
      pg_catalog.to_regprocedure(
        'private.record_sourcing_chat_turn_progress(uuid,uuid,text,text,integer,integer)'
      ),
      pg_catalog.to_regprocedure(
        'private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,'
        || 'text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb)'
      )
    )
  ),
  array[
    'complete_sourcing_chat_turn:provena_migrator:true:search_path=""',
    'record_sourcing_chat_turn_progress:provena_migrator:true:search_path=""'
  ]::text[],
  'both reshaped doors are migrator-owned, definer, with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.record_sourcing_chat_turn_progress(uuid,uuid,text,text,integer,integer)',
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
        'private.record_sourcing_chat_turn_progress(uuid,uuid,text,text,integer,integer)',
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

-- ---------------------------------------------------------------------------
-- The widened gate endpoint set accepts `search`
-- ---------------------------------------------------------------------------

set local role provena_migrator;

select is(
  (private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(), 'search', null, true
  )->>'outcome'),
  'admitted',
  'a fresh search call is admitted with no per-call spacing'
);

reset role;

-- ---------------------------------------------------------------------------
-- Fixture: one Role with an approved Role Brain, claimed for a chat turn
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000015101');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000015111',
  '00000000-0000-4000-8000-000000015101',
  'sourcing-chat-preview-fixture@example.com',
  'Sourcing Chat Preview CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000015121',
  'Sourcing Chat Preview Fixture',
  'sourcing-chat-preview-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000015111'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000015131',
  '00000000-0000-4000-8000-000000015121',
  'Founding Account Executive',
  'active',
  'America/New_York',
  '00000000-0000-4000-8000-000000015111'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000015141',
  '00000000-0000-4000-8000-000000015131'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000015151',
  '00000000-0000-4000-8000-000000015141',
  1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-chat-preview-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000015111'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000015151',
  latest_approved_version_id = '00000000-0000-4000-8000-000000015151'
where id = '00000000-0000-4000-8000-000000015141';

-- PRO-326: a thread exists before its first turn, so the Role opens with one
-- blank thread (no versions yet).
insert into app.strategies (role_id)
values ('00000000-0000-4000-8000-000000015131');

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text, ordinal,
  origin_kind, created_by_member_id, evidence_exemption_reason
)
values (
  '00000000-0000-4000-8000-000000015161',
  '00000000-0000-4000-8000-000000015151',
  'must_have:sourcing-chat-preview-fixture',
  'must_have',
  'Founding sales experience',
  0,
  'human_authored',
  '00000000-0000-4000-8000-000000015111',
  'Synthetic fixture evidence.'
);

create temporary table preview_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000015111',
  '00000000-0000-4000-8000-000000015101',
  '00000000-0000-4000-8000-000000015131',
  'Founding account executives',
  'sourcing-chat-preview-turn-a',
  '00000000-0000-4000-8000-0000000151f1'
) as created;

create temporary table preview_turn_claim on commit drop as
select claimed.*
from preview_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

-- ---------------------------------------------------------------------------
-- record_sourcing_chat_turn_progress: the previewing_people label and
-- monotonic credits_used_milli
-- ---------------------------------------------------------------------------

select throws_ok(
  $$
    select outcome
    from private.record_sourcing_chat_turn_progress(
      (select job_id from preview_turn_claim limit 1),
      (select claim_token from preview_turn_claim limit 1),
      'previewing_people', 'not-allowed', 1, 30
    )
  $$,
  '22023',
  null,
  'previewing_people carrying a detail is refused'
);

select is(
  (
    select progress.outcome
    from preview_turn_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_progress(
      claimed.job_id, claimed.claim_token, 'previewing_people', null, 1, 30
    ) as progress
    limit 1
  ),
  'recorded',
  'a valid previewing_people progress write (no detail) is recorded'
);

select is(
  (
    select turn_row.progress_label || ':' || (turn_row.progress_detail is null)::text
      || ':' || turn_row.credits_used_milli::text
    from preview_turn_claim as claimed
    join app.sourcing_chat_turns as turn_row on turn_row.id = claimed.turn_id
  ),
  'previewing_people:true:30',
  'the turn stores the previewing_people label, no detail and the credits spent'
);

-- A lower reported credits total than the one already stored still records
-- (the round happened), it just never regresses the stored value.
select is(
  (
    select progress.outcome
    from preview_turn_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_progress(
      claimed.job_id, claimed.claim_token, 'drafting_filters', null, 1, 10
    ) as progress
    limit 1
  ),
  'recorded',
  'a round reporting fewer credits than already stored is still recorded'
);

select is(
  (
    select turn_row.credits_used_milli
    from preview_turn_claim as claimed
    join app.sourcing_chat_turns as turn_row on turn_row.id = claimed.turn_id
  ),
  30,
  'credits_used_milli is monotonic: a lower reported total never regresses it'
);

-- ---------------------------------------------------------------------------
-- Spent credits survive a failed turn
-- ---------------------------------------------------------------------------

select is(
  (
    select fail_result.outcome
    from preview_turn_claim as claimed
    cross join lateral private.fail_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id, claimed.claim_token,
      'provider_timeout', false
    ) as fail_result
    limit 1
  ),
  'failed',
  'the turn fails terminally'
);

select is(
  (
    select turn_row.status || ':' || turn_row.credits_used_milli::text
    from preview_turn_claim as claimed
    join app.sourcing_chat_turns as turn_row on turn_row.id = claimed.turn_id
  ),
  'failed:30',
  'a failed turn keeps its spent credits recorded rather than losing them'
);

-- ---------------------------------------------------------------------------
-- admit_sourcing_chat_lookup: the search endpoint, and an endpoint outside
-- the closed three-member set is still refused by this door's own guard
-- even though the shared gate accepts a wider set.
-- ---------------------------------------------------------------------------

create temporary table second_preview_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000015111',
  '00000000-0000-4000-8000-000000015101',
  '00000000-0000-4000-8000-000000015131',
  'Add a ranking signal',
  'sourcing-chat-preview-turn-b',
  '00000000-0000-4000-8000-0000000151f2'
) as created;

create temporary table second_preview_turn_claim on commit drop as
select claimed.*
from second_preview_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

select is(
  (
    select admission.outcome
    from second_preview_turn_claim as claimed
    cross join lateral private.admit_sourcing_chat_lookup(
      claimed.job_id, claimed.claim_token, 'search'
    ) as admission
    limit 1
  ),
  'admitted',
  'a valid admission for the search endpoint is admitted through the shared gate'
);

select throws_ok(
  $$
    select outcome
    from private.admit_sourcing_chat_lookup(
      (select job_id from second_preview_turn_claim limit 1),
      (select claim_token from second_preview_turn_claim limit 1),
      'discovery'
    )
  $$,
  '22023',
  null,
  'an endpoint outside the closed three-member set is refused by this door''s own guard'
);

-- ---------------------------------------------------------------------------
-- complete_sourcing_chat_turn: preview_json bounds and persistence, then
-- load_sourcing_workspace projects it
-- ---------------------------------------------------------------------------

select throws_ok(
  $$
    select outcome
    from private.complete_sourcing_chat_turn(
      (select job_id from second_preview_turn_claim limit 1),
      (select ai_run_id from second_preview_turn_claim limit 1),
      (select claim_token from second_preview_turn_claim limit 1),
      '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
      'I set up a search.', 'Current title includes Founding Account Executive',
      'No ranking criteria yet.', '[]'::jsonb, '{}'::jsonb, 10, 5, 0,
      '{"matchCount":1240,"matchCountRelation":null,"samples":[{},{},{},{},{},{}]}'::jsonb,
      '[]'::jsonb
    )
  $$,
  '22023',
  null,
  'a preview carrying six samples exceeds the five-sample bound and is refused'
);

select throws_ok(
  $$
    select outcome
    from private.complete_sourcing_chat_turn(
      (select job_id from second_preview_turn_claim limit 1),
      (select ai_run_id from second_preview_turn_claim limit 1),
      (select claim_token from second_preview_turn_claim limit 1),
      null::jsonb,
      'Should this include contractors, or full-time only?', null::text,
      null::text, '[]'::jsonb, '{}'::jsonb, 10, 5, 0,
      '{"matchCount":1240,"matchCountRelation":null,"samples":[]}'::jsonb,
      '[]'::jsonb
    )
  $$,
  '22023',
  null,
  'a preview alongside a null spec (a clarifying question) is refused'
);

select is(
  (
    select completed.outcome
    from second_preview_turn_claim as claimed
    cross join lateral private.complete_sourcing_chat_turn(
      claimed.job_id, claimed.ai_run_id, claimed.claim_token,
      '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
      'I set up a search.', 'Current title includes Founding Account Executive',
      'No ranking criteria yet.', '[]'::jsonb, '{}'::jsonb, 10, 5, 0,
      '{"matchCount":1240,"matchCountRelation":null,"samples":[{"fullName":"Fake Preview Person","currentTitle":"Founding Account Executive","currentCompanyName":"Fake Fintech Co","linkedinUrl":"https://www.linkedin.com/in/fake-preview-person"}]}'::jsonb,
      '[]'::jsonb
    ) as completed
    limit 1
  ),
  'completed',
  'a preview whose samples are within bounds is accepted and the version appended'
);

select is(
  (
    select turn_row.preview_json ->> 'matchCount'
    from second_preview_turn_claim as claimed
    join app.sourcing_chat_turns as turn_row on turn_row.id = claimed.turn_id
  ),
  '1240',
  'the turn stores the kept preview'
);

-- Both turns share one `created_at` (`transaction_timestamp()` is fixed for
-- the whole test transaction), so `turns_json`'s position between them is
-- not deterministic; find each by its own id instead of by index. `->>`
-- (not `->`) is required for the null check: `->` never collapses a JSON
-- `null` value to SQL NULL, only `->>` does.
select is(
  (
    select turn_element -> 'preview' ->> 'matchCount'
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000015111',
      '00000000-0000-4000-8000-000000015101',
      '00000000-0000-4000-8000-000000015131'
    ) as workspace,
    lateral pg_catalog.jsonb_array_elements(workspace.turns_json) as turn_element
    where turn_element ->> 'id' = (
      select claimed.turn_id::text from second_preview_turn_claim as claimed limit 1
    )
  ),
  '1240',
  'load_sourcing_workspace projects the completed turn''s kept preview'
);

select is(
  (
    select (turn_element ->> 'preview') is null
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000015111',
      '00000000-0000-4000-8000-000000015101',
      '00000000-0000-4000-8000-000000015131'
    ) as workspace,
    lateral pg_catalog.jsonb_array_elements(workspace.turns_json) as turn_element
    where turn_element ->> 'id' = (
      select claimed.turn_id::text from preview_turn_claim as claimed limit 1
    )
  ),
  true,
  'the earlier failed turn (F9 (PRO-259) turn a) projects a null preview'
);

-- ---------------------------------------------------------------------------
-- Prompt v5 is the sole active prompt, v4 retired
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
    where prompt_row.id = 'c7000000-0000-4000-8000-000000000004'
      and prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 4
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v4 prompt is retired rather than deleted'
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
  'the v5 prompt is retired rather than deleted, once F10''s migration runs'
);

select * from finish();

reset role;

rollback;
