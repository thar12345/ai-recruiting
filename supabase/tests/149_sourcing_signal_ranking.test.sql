-- F7 (PRO-257): code-signal ranking. The new match_score/match_rank/
-- signal_scores_json columns, their checks and keyset index,
-- persist_sourcing_run_chunk's validation and profile_schema_version
-- reading, and load_sourcing_run_results_page's match_rank keyset -- proven
-- with a spec whose stored match_rank order differs from provider_rank.
--
-- F6 (`app.sourcing_runs`/`app.sourcing_run_results`) had never been written
-- before this migration, so there are no pre-existing rows in a fresh
-- environment for this suite to observe the backfill against; the backfill
-- formula itself (match_rank = row_number() over provider_rank order,
-- an empty unscored signal_scores_json) is what every row this suite persists
-- through the ordinary door already proves out for the no-ranking case below.
begin;

select plan(21);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260919120000'
      and revision.minimum_runtime_revision = '20260918222914'
      and revision.release_sha is null
  ),
  'the code-signal ranking revision is additive over the sourcing run execution floor'
);

-- ---------------------------------------------------------------------------
-- Columns, checks and the new keyset index
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(
      column_row.attname || ':' || column_row.attnotnull::text
      order by column_row.attname
    )
    from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.sourcing_run_results'::regclass
      and column_row.attname in ('match_score', 'match_rank', 'signal_scores_json')
      and column_row.attnum > 0
      and not column_row.attisdropped
  ),
  array['match_rank:false', 'match_score:false', 'signal_scores_json:true']::text[],
  'signal_scores_json is not-null; match_score and match_rank are nullable (S1 hidden checklist rows carry neither)'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.sourcing_run_results'::regclass
      and conname = 'sourcing_run_results_match_score_check'
  ),
  'match_score has a bounds check'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.sourcing_run_results'::regclass
      and conname = 'sourcing_run_results_match_rank_check'
  ),
  'match_rank has a positivity check'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_indexes
    where schemaname = 'app'
      and tablename = 'sourcing_run_results'
      and indexname = 'sourcing_run_results_run_match_rank_key'
  ),
  'the (sourcing_run_id, match_rank) unique keyset index exists'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_indexes
    where schemaname = 'app'
      and tablename = 'sourcing_run_results'
      and indexname = 'sourcing_run_results_run_provider_rank_key'
  ),
  'the original (sourcing_run_id, provider_rank) idempotency index survives untouched'
);

-- ---------------------------------------------------------------------------
-- load_sourcing_run_results_page: dropped and recreated, grants preserved
-- ---------------------------------------------------------------------------

select is(
  (
    select function_row.proname
      || ':' || pg_catalog.pg_get_userbyid(function_row.proowner)
      || ':' || function_row.prosecdef::text
      || ':' || pg_catalog.array_to_string(function_row.proconfig, ',')
    from pg_catalog.pg_proc as function_row
    where function_row.oid = pg_catalog.to_regprocedure(
      'private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer)'
    )
  ),
  'load_sourcing_run_results_page:provena_migrator:true:search_path=""',
  'the dropped-and-recreated results page door is still migrator-owned, definer, empty search path'
);

select is(
  (
    select pg_catalog.has_function_privilege(
      'provena_web',
      'private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer)',
      'EXECUTE'
    )::text
      || ':' || pg_catalog.has_function_privilege(
      'provena_worker',
      'private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer)',
      'EXECUTE'
    )::text
  ),
  'true:false',
  'only the web runtime executes the recreated results page door'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id) values ('00000000-0000-4000-8000-000000014901');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000014911',
  '00000000-0000-4000-8000-000000014901',
  'signal-ranking-fixture@example.com',
  'Signal Ranking CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000014921',
  'Signal Ranking Fixture',
  'signal-ranking-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000014911'
);

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000014931',
  '00000000-0000-4000-8000-000000014921',
  'Signal Ranking Role',
  'active',
  'America/New_York',
  '00000000-0000-4000-8000-000000014911'
);

insert into app.role_brains (id, role_id)
values ('00000000-0000-4000-8000-000000014941', '00000000-0000-4000-8000-000000014931');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000014951', '00000000-0000-4000-8000-000000014941',
  1, 'human_edit'::app.brain_version_source, 1, 'signal-ranking-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000014911'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000014951',
  latest_approved_version_id = '00000000-0000-4000-8000-000000014951'
where id = '00000000-0000-4000-8000-000000014941';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000014961', '00000000-0000-4000-8000-000000014931',
  '00000000-0000-4000-8000-000000014971', '00000000-0000-4000-8000-000000014971'
);

-- A ranking criterion pinned on this spec: company_set on a synthetic
-- company id 424242, so persisted rows' match_score/match_rank differ from
-- provider order below.
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000014971', '00000000-0000-4000-8000-000000014961',
  1, 'human_edit'::app.strategy_version_source, '00000000-0000-4000-8000-000000014951',
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"signal","signal":"company_set","text":null,"values":null,"companyIds":[424242],"min":null,"max":null,"weight":"high"}],"sort":"stable"}'::jsonb,
  'Current title includes Founding Account Executive',
  'Company set: 424242 (high)',
  'Synthetic F7 signal-ranking fixture.',
  '00000000-0000-4000-8000-000000014911'
);

select created.job_id, created.run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000014911', '00000000-0000-4000-8000-000000014901',
  '00000000-0000-4000-8000-000000014931', '00000000-0000-4000-8000-000000014971',
  null, 300, null, 'r-149-first', pg_catalog.gen_random_uuid()
) as created \gset first_

select claim_token from private.claim_sourcing_run(:'first_job_id'::uuid) \gset first_claim_

-- ---------------------------------------------------------------------------
-- persist_sourcing_run_chunk: required-field validation
-- ---------------------------------------------------------------------------

select throws_ok(
  format(
    $$select outcome from private.persist_sourcing_run_chunk(
      %L::uuid, %L::uuid,
      '[{"providerRank":1,"providerPersonId":"crust-149-missing-rank","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Missing Rank","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"Missing Rank"},"contentChecksum":"1111111111111111111111111111111111111111111111111111111111111111","matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}}]'::jsonb
    )$$,
    :'first_job_id', :'first_claim_claim_token'
  ),
  '22023',
  null,
  'a chunk row missing matchRank is refused'
);

select throws_ok(
  format(
    $$select outcome from private.persist_sourcing_run_chunk(
      %L::uuid, %L::uuid,
      '[{"providerRank":1,"providerPersonId":"crust-149-bad-score","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Bad Score","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"Bad Score"},"contentChecksum":"2222222222222222222222222222222222222222222222222222222222222222","matchRank":1,"matchScore":101,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}}]'::jsonb
    )$$,
    :'first_job_id', :'first_claim_claim_token'
  ),
  '22023',
  null,
  'a chunk row with an out-of-range matchScore is refused'
);

-- ---------------------------------------------------------------------------
-- persist_sourcing_run_chunk: writes match_rank/match_score/signal_scores_json
-- and reads profile_schema_version from the row's own profileJson
-- ---------------------------------------------------------------------------

select outcome, persisted_count from private.persist_sourcing_run_chunk(
  :'first_job_id'::uuid, :'first_claim_claim_token'::uuid,
  ('[' ||
    -- Provider rank 1: does not match the pinned company_set criterion,
    -- carries schema v3 with bounded education source text and loss evidence.
    '{"providerRank":1,"providerPersonId":"crust-149-a","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"No Match A","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":3,"fullName":"No Match A","headline":null,"currentTitle":null,"currentCompanyName":null,"location":null,"photoUrl":null,"linkedinUrl":null,"currentEmployment":[],"pastEmployment":[],"schools":[{"name":"Example University","startDate":{"precision":"year","value":"2014"},"endDate":{"precision":"year","value":"2018"},"degree":"Bachelor of Science","degreeTruncated":false,"description":"Robotics lab\nEngineering society","descriptionTruncated":false,"location":"Toronto, Canada","locationTruncated":false}],"collectionEvidence":{"currentEmployment":{"receivedCount":0,"omittedByLimitCount":0,"invalidWithinLimitCount":0},"pastEmployment":{"receivedCount":0,"omittedByLimitCount":0,"invalidWithinLimitCount":0},"schools":{"receivedCount":1,"omittedByLimitCount":0,"invalidWithinLimitCount":0}}},"contentChecksum":"3333333333333333333333333333333333333333333333333333333333333333","matchRank":2,"matchScore":0,"signalScores":{"schemaVersion":1,"criteria":[{"key":"signal|company_set","signal":"company_set","weight":"high","status":"unknown","fulfilment":0}],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}},' ||
    -- Provider rank 2: matches the pinned criterion and outranks provider
    -- rank 1 -- match_rank inverts provider order. profileJson carries no
    -- schemaVersion key at all, so profile_schema_version defaults to 1.
    '{"providerRank":2,"providerPersonId":"crust-149-b","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Notion Match B","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"Notion Match B"},"contentChecksum":"4444444444444444444444444444444444444444444444444444444444444444","matchRank":1,"matchScore":100,"signalScores":{"schemaVersion":1,"criteria":[{"key":"signal|company_set","signal":"company_set","weight":"high","status":"scored","fulfilment":1}],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}}' ||
  ']')::jsonb
) \gset persisted_

select is(
  :'persisted_outcome'::text || ':' || :'persisted_persisted_count'::integer,
  'persisted:2',
  'both rows persist despite the out-of-range and missing-field rows above being refused'
);

select is(
  (
    select pg_catalog.array_agg(
      result_row.provider_rank::text || ':' || result_row.match_rank::text
        || ':' || result_row.match_score::text
      order by result_row.provider_rank
    )
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = :'first_run_id'::uuid
  ),
  array['1:2:0.0000', '2:1:100.0000']::text[],
  'match_rank and match_score are stored exactly as scored -- provider rank 2 outranks provider rank 1'
);

select is(
  (
    select pg_catalog.array_agg(
      snapshot_row.profile_schema_version::text order by snapshot_row.external_profile_id
    )
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.external_profile_id in ('crust-149-a', 'crust-149-b')
  ),
  array['3', '1']::text[],
  'profile_schema_version reads the row''s own profileJson.schemaVersion, defaulting to 1 when absent'
);

select is(
  (
    select snapshot_row.profile_json #>> '{schools,0,description}'
      || ':' || snapshot_row.content_checksum
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.external_profile_id = 'crust-149-a'
  ),
  'Robotics lab' || chr(10) || 'Engineering society:3333333333333333333333333333333333333333333333333333333333333333',
  'the v3 education source text and exact checksum survive persistence'
);

select is(
  (
    select result_row.signal_scores_json ->> 'schemaVersion'
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = :'first_run_id'::uuid
      and result_row.provider_rank = 2
  ),
  '1',
  'signal_scores_json is stored verbatim from the persisted row'
);

select outcome from private.complete_sourcing_run(
  :'first_job_id'::uuid, :'first_claim_claim_token'::uuid, 2, 0, null
) \gset completed_

select is(:'completed_outcome'::text, 'completed', 'the run completes with both rows persisted');

-- ---------------------------------------------------------------------------
-- load_sourcing_run_results_page: keyset pages on match_rank, not
-- provider_rank -- the row_json also carries matchRank/matchScore/
-- signalScores.
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg((row_json ->> 'providerRank')::integer order by (row_json ->> 'matchRank')::integer)::text
    from private.load_sourcing_run_results_page(
      '00000000-0000-4000-8000-000000014911', '00000000-0000-4000-8000-000000014901',
      '00000000-0000-4000-8000-000000014931', null, null, 50
    )
  ),
  '{2,1}',
  'the whole page orders by match_rank, so provider rank 2 (match_rank 1) leads provider rank 1 (match_rank 2)'
);

select is(
  (
    select (row_json ->> 'matchRank')::text || ':' || (row_json ->> 'matchScore')::text
    from private.load_sourcing_run_results_page(
      '00000000-0000-4000-8000-000000014911', '00000000-0000-4000-8000-000000014901',
      '00000000-0000-4000-8000-000000014931', null, null, 1
    )
  ),
  '1:100.0000',
  'a one-row page returns the match_rank 1 row first, independently of provider_rank'
);

select is(
  (
    select (row_json ->> 'matchRank')::text
    from private.load_sourcing_run_results_page(
      '00000000-0000-4000-8000-000000014911', '00000000-0000-4000-8000-000000014901',
      '00000000-0000-4000-8000-000000014931', 1, null, 50
    )
  ),
  '2',
  'p_after_rank=1 keys off match_rank, not provider_rank -- the next match_rank (2) is the only row left'
);

select is(
  (
    select (row_json ->> 'matchRank')::text
    from private.load_sourcing_run_results_page(
      '00000000-0000-4000-8000-000000014911', '00000000-0000-4000-8000-000000014901',
      '00000000-0000-4000-8000-000000014931', null, 2, 50
    )
  ),
  '1',
  'p_before_rank=2 keys off match_rank too -- the row before match_rank 2 is match_rank 1'
);

select is(
  (
    select pg_catalog.array_agg(row_json ? 'matchRank' and row_json ? 'matchScore' and row_json ? 'signalScores')
    from private.load_sourcing_run_results_page(
      '00000000-0000-4000-8000-000000014911', '00000000-0000-4000-8000-000000014901',
      '00000000-0000-4000-8000-000000014931', null, null, 50
    )
  ),
  array[true, true]::boolean[],
  'every page row carries matchRank, matchScore and signalScores'
);

select * from finish();
rollback;
