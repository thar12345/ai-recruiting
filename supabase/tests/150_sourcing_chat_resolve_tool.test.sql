-- F8 (PRO-258): agent tool `resolve`. The two new worker-only doors --
-- recording tool-loop progress and admitting one resolve call through the
-- shared account-wide Crust pacing gate -- their grants, fencing, the
-- `looking_up` progress label/detail constraint, monotonic `tool_call_count`,
-- the widened gate endpoint set, `load_sourcing_workspace`'s new
-- `progressDetail` projection, and prompt v4 (F9, PRO-259 retires it for v5;
-- see suite 151).
begin;

select plan(27);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260919130000'
      and revision.minimum_runtime_revision = '20260919120000'
      and revision.release_sha is null
  ),
  'the resolve tool revision is additive over the code-signal ranking floor'
);

-- ---------------------------------------------------------------------------
-- The two new doors are migrator-owned, definer, worker-only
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
        'private.admit_sourcing_chat_lookup(uuid,uuid,text)'
      )
    )
  ),
  array[
    'admit_sourcing_chat_lookup:provena_migrator:true:search_path=""',
    'record_sourcing_chat_turn_progress:provena_migrator:true:search_path=""'
  ]::text[],
  'both new doors are migrator-owned, definer, with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.record_sourcing_chat_turn_progress(uuid,uuid,text,text,integer,integer)',
        'private.admit_sourcing_chat_lookup(uuid,uuid,text)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_worker', signatures.signature, 'EXECUTE'
    )
  ),
  2,
  'the worker runtime executes both new doors'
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
        'private.admit_sourcing_chat_lookup(uuid,uuid,text)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, web or backup identity reaches either new worker door'
);

-- ---------------------------------------------------------------------------
-- The widened gate endpoint set
-- ---------------------------------------------------------------------------

select ok(
  (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid)
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.crust_token_rate_gate'::regclass
      and constraint_row.conname = 'crust_token_rate_gate_last_admission_check'
  ) like '%''identify''%'
  and (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid)
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.crust_token_rate_gate'::regclass
      and constraint_row.conname = 'crust_token_rate_gate_last_admission_check'
  ) like '%''autocomplete''%',
  'the gate''s last-admission check accepts identify and autocomplete'
);

-- The gate function is owned by provena_migrator with no public grant;
-- calling it directly needs the owning role's implicit privilege. Reset
-- back to the default role before the fixture's own auth.users insert,
-- which needs the opposite: auth schema access provena_migrator lacks.
set local role provena_migrator;

select is(
  (private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(), 'unsupported_endpoint', null, false
  )->>'outcome'),
  'unavailable',
  'an endpoint outside the widened closed set is still refused'
);

select is(
  (private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(), 'identify', null, true
  )->>'outcome'),
  'admitted',
  'a fresh identify call is admitted with no per-call spacing'
);

select is(
  (private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(), 'autocomplete', null, true
  )->>'outcome'),
  'admitted',
  'a fresh autocomplete call is admitted right after, since neither carries an RPM spacing'
);

reset role;

-- ---------------------------------------------------------------------------
-- Fixture: one Role with an approved Role Brain, claimed for a chat turn
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000015001');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000015011',
  '00000000-0000-4000-8000-000000015001',
  'sourcing-chat-resolve-fixture@example.com',
  'Sourcing Chat Resolve CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000015021',
  'Sourcing Chat Resolve Fixture',
  'sourcing-chat-resolve-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000015011'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000015031',
  '00000000-0000-4000-8000-000000015021',
  'Founding Account Executive',
  'active',
  'America/New_York',
  '00000000-0000-4000-8000-000000015011'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000015041',
  '00000000-0000-4000-8000-000000015031'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000015051',
  '00000000-0000-4000-8000-000000015041',
  1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-chat-resolve-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000015011'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000015051',
  latest_approved_version_id = '00000000-0000-4000-8000-000000015051'
where id = '00000000-0000-4000-8000-000000015041';

-- PRO-326: a thread exists before its first turn, so the Role opens with one
-- blank thread (no versions yet).
insert into app.strategies (role_id)
values ('00000000-0000-4000-8000-000000015031');

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text, ordinal,
  origin_kind, created_by_member_id, evidence_exemption_reason
)
values (
  '00000000-0000-4000-8000-000000015061',
  '00000000-0000-4000-8000-000000015051',
  'must_have:sourcing-chat-resolve-fixture',
  'must_have',
  'Founding sales experience',
  0,
  'human_authored',
  '00000000-0000-4000-8000-000000015011',
  'Synthetic fixture evidence.'
);

create temporary table resolve_turn_request on commit drop as
select *
from private.request_sourcing_chat_turn(
  '00000000-0000-4000-8000-000000015011',
  '00000000-0000-4000-8000-000000015001',
  '00000000-0000-4000-8000-000000015031',
  'Engineers who worked at Ramp',
  'sourcing-chat-resolve-turn',
  '00000000-0000-4000-8000-0000000150f1'
) as created;

create temporary table resolve_turn_claim on commit drop as
select claimed.*
from resolve_turn_request as created
cross join lateral private.claim_sourcing_chat_turn(created.job_id) as claimed;

-- ---------------------------------------------------------------------------
-- record_sourcing_chat_turn_progress: fencing, the label/detail rule and the
-- monotonic tool-call count
-- ---------------------------------------------------------------------------

select is(
  (
    select outcome from private.record_sourcing_chat_turn_progress(
      pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
      'drafting_filters', null, 0, 0
    )
  ),
  'not_found',
  'progress against an unknown job is not_found'
);

select is(
  (
    select progress.outcome
    from resolve_turn_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_progress(
      claimed.job_id, pg_catalog.gen_random_uuid(), 'drafting_filters', null, 0, 0
    ) as progress
    limit 1
  ),
  'not_found',
  'progress against the right job but the wrong claim token is not_found, same as a missing job'
);

select throws_ok(
  $$
    select outcome
    from private.record_sourcing_chat_turn_progress(
      (select job_id from resolve_turn_claim limit 1),
      (select claim_token from resolve_turn_claim limit 1),
      'looking_up', null, 1, 0
    )
  $$,
  '22023',
  null,
  'looking_up with no detail is refused'
);

select throws_ok(
  $$
    select outcome
    from private.record_sourcing_chat_turn_progress(
      (select job_id from resolve_turn_claim limit 1),
      (select claim_token from resolve_turn_claim limit 1),
      'drafting_filters', 'Ramp', 1, 0
    )
  $$,
  '22023',
  null,
  'drafting_filters carrying a detail is refused'
);

select is(
  (
    select progress.outcome
    from resolve_turn_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_progress(
      claimed.job_id, claimed.claim_token, 'looking_up', 'Ramp', 1, 0
    ) as progress
    limit 1
  ),
  'recorded',
  'a valid looking_up progress write is recorded'
);

select is(
  (
    select turn_row.progress_label || ':' || turn_row.progress_detail
      || ':' || turn_row.tool_call_count::text
    from resolve_turn_claim as claimed
    join app.sourcing_chat_turns as turn_row on turn_row.id = claimed.turn_id
  ),
  'looking_up:Ramp:1',
  'the turn stores the looking_up label, its detail and the tool-call count'
);

-- A lower reported count than the one already stored still records (the
-- round happened), it just never regresses the stored value.
select is(
  (
    select progress.outcome
    from resolve_turn_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_progress(
      claimed.job_id, claimed.claim_token, 'looking_up', 'Robinhood', 0, 0
    ) as progress
    limit 1
  ),
  'recorded',
  'a round reporting a lower tool-call count than already stored is still recorded'
);

select is(
  (
    select turn_row.tool_call_count
    from resolve_turn_claim as claimed
    join app.sourcing_chat_turns as turn_row on turn_row.id = claimed.turn_id
  ),
  1,
  'tool_call_count is monotonic: a lower reported count never regresses it'
);

select is(
  (
    select progress.outcome
    from resolve_turn_claim as claimed
    cross join lateral private.record_sourcing_chat_turn_progress(
      claimed.job_id, claimed.claim_token, 'drafting_filters', null, 2, 0
    ) as progress
    limit 1
  ),
  'recorded',
  'resetting back to drafting_filters with no detail is recorded'
);

select is(
  (
    select turn_row.progress_label || ':' || (turn_row.progress_detail is null)::text
      || ':' || turn_row.tool_call_count::text
    from resolve_turn_claim as claimed
    join app.sourcing_chat_turns as turn_row on turn_row.id = claimed.turn_id
  ),
  'drafting_filters:true:2',
  'the turn resets to drafting_filters with a null detail and an advanced count'
);

-- ---------------------------------------------------------------------------
-- admit_sourcing_chat_lookup: same fence, then the shared gate
-- ---------------------------------------------------------------------------

select is(
  (
    select outcome from private.admit_sourcing_chat_lookup(
      pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), 'identify'
    )
  ),
  'not_found',
  'admission against an unknown job is not_found'
);

select is(
  (
    select admission.outcome
    from resolve_turn_claim as claimed
    cross join lateral private.admit_sourcing_chat_lookup(
      claimed.job_id, pg_catalog.gen_random_uuid(), 'identify'
    ) as admission
    limit 1
  ),
  'not_found',
  'admission against the right job but the wrong claim token is not_found, same as a missing job'
);

select is(
  (
    select admission.outcome
    from resolve_turn_claim as claimed
    cross join lateral private.admit_sourcing_chat_lookup(
      claimed.job_id, claimed.claim_token, 'autocomplete'
    ) as admission
    limit 1
  ),
  'admitted',
  'a valid admission for the exact live claim is admitted through the shared gate'
);

-- ---------------------------------------------------------------------------
-- load_sourcing_workspace projects progressDetail
-- ---------------------------------------------------------------------------

select is(
  (
    select workspace.turns_json -> 0 ->> 'progressDetail'
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000015011',
      '00000000-0000-4000-8000-000000015001',
      '00000000-0000-4000-8000-000000015031'
    ) as workspace
  ),
  null,
  'the newest turn''s progressDetail reads null once progress is back to drafting_filters'
);

-- ---------------------------------------------------------------------------
-- Prompt v4 is the sole active prompt, v3 retired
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
    where prompt_row.id = 'c7000000-0000-4000-8000-000000000003'
      and prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.version_number = 3
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is not null
  ),
  'the v3 prompt is retired rather than deleted'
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
  'the v4 prompt is retired rather than deleted, once F9''s migration runs'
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
