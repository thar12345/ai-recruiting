-- F6 (PRO-256): one bounded provider search, persisted candidates, a real
-- results table. Every request gate, the never-retry claim/settle machinery,
-- chunk idempotency, eligibility precedence, identity conflict and the
-- keyset results page are asserted here.
begin;

select plan(52);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260918222914'
      and revision.minimum_runtime_revision = '20260918180000'
      and revision.release_sha is null
  ),
  'the sourcing run execution revision is additive over the confirm-readback floor'
);

-- ---------------------------------------------------------------------------
-- Function identity, ownership and grants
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
        'private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid)'
      ),
      pg_catalog.to_regprocedure('private.claim_sourcing_run(uuid)'),
      pg_catalog.to_regprocedure(
        'private.persist_sourcing_run_chunk(uuid,uuid,jsonb)'
      ),
      pg_catalog.to_regprocedure(
        'private.complete_sourcing_run(uuid,uuid,integer,integer,bigint)'
      ),
      pg_catalog.to_regprocedure(
        'private.fail_sourcing_run(uuid,uuid,text,bigint)'
      ),
      pg_catalog.to_regprocedure('private.dead_letter_sourcing_run(uuid)'),
      pg_catalog.to_regprocedure('private.load_sourcing_workspace(uuid,uuid,uuid)'),
      pg_catalog.to_regprocedure(
        'private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer)'
      ),
      pg_catalog.to_regprocedure(
        'private.settle_sourcing_run_failed(uuid,uuid,text,bigint)'
      )
    )
  ),
  array[
    'claim_sourcing_run:provena_migrator:true:search_path=""',
    'complete_sourcing_run:provena_migrator:true:search_path=""',
    'dead_letter_sourcing_run:provena_migrator:true:search_path=""',
    'fail_sourcing_run:provena_migrator:true:search_path=""',
    'load_sourcing_run_results_page:provena_migrator:true:search_path=""',
    'load_sourcing_workspace:provena_migrator:true:search_path=""',
    'persist_sourcing_run_chunk:provena_migrator:true:search_path=""',
    'request_sourcing_run:provena_migrator:true:search_path=""',
    'settle_sourcing_run_failed:provena_migrator:true:search_path=""'
  ]::text[],
  'every door and the internal settlement helper are migrator-owned, definer, with an empty search path'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid)',
        'private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer)',
        'private.load_sourcing_workspace(uuid,uuid,uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_web', signatures.signature, 'EXECUTE'
    )
  ),
  3,
  'the web runtime executes the request door, the results page and the workspace loader'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.claim_sourcing_run(uuid)',
        'private.persist_sourcing_run_chunk(uuid,uuid,jsonb)',
        'private.complete_sourcing_run(uuid,uuid,integer,integer,bigint)',
        'private.fail_sourcing_run(uuid,uuid,text,bigint)',
        'private.dead_letter_sourcing_run(uuid)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      'provena_worker', signatures.signature, 'EXECUTE'
    )
  ),
  5,
  'the worker runtime executes exactly the five doors'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join pg_catalog.unnest(
      array[
        'private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid)',
        'private.claim_sourcing_run(uuid)',
        'private.persist_sourcing_run_chunk(uuid,uuid,jsonb)',
        'private.complete_sourcing_run(uuid,uuid,integer,integer,bigint)',
        'private.fail_sourcing_run(uuid,uuid,text,bigint)',
        'private.dead_letter_sourcing_run(uuid)',
        'private.load_sourcing_run_results_page(uuid,uuid,uuid,integer,integer,integer)',
        'private.load_sourcing_workspace(uuid,uuid,uuid)',
        'private.settle_sourcing_run_failed(uuid,uuid,text,bigint)'
      ]
    ) as signatures(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name, signatures.signature, 'EXECUTE'
    )
  ),
  'no API, Auth or backup identity reaches any door, and the internal helper reaches nobody'
);

select ok(
  not (
    pg_catalog.has_function_privilege(
      'provena_worker',
      'private.request_sourcing_run(uuid,uuid,uuid,uuid,bigint,integer,jsonb,text,uuid)',
      'EXECUTE'
    )
    or pg_catalog.has_function_privilege(
      'provena_web', 'private.claim_sourcing_run(uuid)', 'EXECUTE'
    )
  ),
  'the request door and the worker doors stay on opposite sides of the runtime split'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array['app.sourcing_runs', 'app.sourcing_run_results']
    ) as table_names(table_name)
    cross join pg_catalog.unnest(
      array['provena_web', 'provena_worker']
    ) as role_names(role_name)
    where pg_catalog.has_table_privilege(
      role_names.role_name, table_names.table_name, 'SELECT'
    )
  ),
  0,
  'the run tables still have no runtime grants; only the guarded doors reach them'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000014801');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000014811',
  '00000000-0000-4000-8000-000000014801',
  'sourcing-run-fixture@example.com',
  'Sourcing Run CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000014821',
  'Sourcing Run Fixture',
  'sourcing-run-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000014811'
);

insert into app.roles (
  id, company_id, title, status, time_zone, archived_at, created_by_member_id
)
select
  role_id, '00000000-0000-4000-8000-000000014821', role_title,
  role_status::app.role_status, 'America/New_York',
  case when role_status = 'archived' then pg_catalog.transaction_timestamp() end,
  '00000000-0000-4000-8000-000000014811'
from (
  values
    ('00000000-0000-4000-8000-000000014831'::uuid, 'Main Role', 'active'),
    ('00000000-0000-4000-8000-000000014832'::uuid, 'Archived Role', 'archived'),
    ('00000000-0000-4000-8000-000000014833'::uuid, 'Unapproved Strategy Role', 'active')
) as fixture_roles(role_id, role_title, role_status);

insert into app.role_brains (id, role_id)
select brain_id, role_id
from (
  values
    ('00000000-0000-4000-8000-000000014841'::uuid, '00000000-0000-4000-8000-000000014831'::uuid),
    ('00000000-0000-4000-8000-000000014842'::uuid, '00000000-0000-4000-8000-000000014832'::uuid),
    ('00000000-0000-4000-8000-000000014843'::uuid, '00000000-0000-4000-8000-000000014833'::uuid)
) as fixture_brains(brain_id, role_id);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select
  version_id, brain_id, 1, 'human_edit'::app.brain_version_source, 1,
  'sourcing-run-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000014811'
from (
  values
    ('00000000-0000-4000-8000-000000014851'::uuid, '00000000-0000-4000-8000-000000014841'::uuid),
    ('00000000-0000-4000-8000-000000014852'::uuid, '00000000-0000-4000-8000-000000014842'::uuid),
    ('00000000-0000-4000-8000-000000014853'::uuid, '00000000-0000-4000-8000-000000014843'::uuid)
) as fixture_versions(version_id, brain_id);

-- The Unapproved Strategy Role's Brain is approved-and-current too, so the
-- request door's refusal on it is proven to come from the strategy, not the
-- Brain.
update app.role_brains as brain_row
set current_version_id = approved.version_id, latest_approved_version_id = approved.version_id
from (
  values
    ('00000000-0000-4000-8000-000000014841'::uuid, '00000000-0000-4000-8000-000000014851'::uuid),
    ('00000000-0000-4000-8000-000000014842'::uuid, '00000000-0000-4000-8000-000000014852'::uuid),
    ('00000000-0000-4000-8000-000000014843'::uuid, '00000000-0000-4000-8000-000000014853'::uuid)
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values
  ('00000000-0000-4000-8000-000000014861', '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-000000014871', '00000000-0000-4000-8000-000000014871'),
  ('00000000-0000-4000-8000-000000014862', '00000000-0000-4000-8000-000000014832', '00000000-0000-4000-8000-000000014872', '00000000-0000-4000-8000-000000014872'),
  ('00000000-0000-4000-8000-000000014863', '00000000-0000-4000-8000-000000014833', '00000000-0000-4000-8000-000000014873', null);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
select
  version_id, strategy_id, 1, 'human_edit'::app.strategy_version_source,
  brain_version_id,
  '{"filters":[{"field":"current_title","mode":"include","values":["Founding Account Executive"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}'::jsonb,
  'Current title includes Founding Account Executive',
  'No ranking criteria yet',
  'Synthetic F6 integration fixture.',
  '00000000-0000-4000-8000-000000014811'
from (
  values
    ('00000000-0000-4000-8000-000000014871'::uuid, '00000000-0000-4000-8000-000000014861'::uuid, '00000000-0000-4000-8000-000000014851'::uuid),
    ('00000000-0000-4000-8000-000000014872'::uuid, '00000000-0000-4000-8000-000000014862'::uuid, '00000000-0000-4000-8000-000000014852'::uuid),
    ('00000000-0000-4000-8000-000000014873'::uuid, '00000000-0000-4000-8000-000000014863'::uuid, '00000000-0000-4000-8000-000000014853'::uuid)
) as fixture_strategy_versions(version_id, strategy_id, brain_version_id);

-- ---------------------------------------------------------------------------
-- request_sourcing_run: gates
-- ---------------------------------------------------------------------------

select is(
  (select refused.outcome from private.request_sourcing_run(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-000000014871',
    0, 300, null, 'r-actor', pg_catalog.gen_random_uuid()
  ) as refused),
  'actor_forbidden',
  'an unrecognized actor cannot request a run'
);

select is(
  (select refused.outcome from private.request_sourcing_run(
    '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
    '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-000000014871',
    0, 150, null, 'r-invalid-size', pg_catalog.gen_random_uuid()
  ) as refused),
  'invalid_request',
  'a batch size outside the closed set of five is refused'
);

select is(
  (
    select pg_catalog.array_agg(
      trial.size::text || ':' || result.outcome order by trial.size
    )
    from (values (100), (200), (300), (400), (500)) as trial(size)
    cross join lateral private.request_sourcing_run(
      '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
      '00000000-0000-4000-8000-000000014833', '00000000-0000-4000-8000-000000014873',
      null, trial.size, null,
      'r-size-' || trial.size::text, pg_catalog.gen_random_uuid()
    ) as result
  ),
  array['100:not_approved', '200:not_approved', '300:not_approved', '400:not_approved', '500:not_approved']::text[],
  'every one of the five supported sizes reaches the same strategy-approval gate'
);

select is(
  (select refused.outcome from private.request_sourcing_run(
    '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
    pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000014871',
    0, 300, null, 'r-role-not-found', pg_catalog.gen_random_uuid()
  ) as refused),
  'role_not_found',
  'an unknown Role is refused'
);

select is(
  (select refused.outcome from private.request_sourcing_run(
    '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
    '00000000-0000-4000-8000-000000014832', '00000000-0000-4000-8000-000000014872',
    0, 300, null, 'r-archived', pg_catalog.gen_random_uuid()
  ) as refused),
  'role_locked',
  'an archived Role is refused'
);

select is(
  (select refused.outcome from private.request_sourcing_run(
    '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
    '00000000-0000-4000-8000-000000014833', '00000000-0000-4000-8000-000000014873',
    null, 300, null, 'r-not-approved', pg_catalog.gen_random_uuid()
  ) as refused),
  'not_approved',
  'a Role whose current strategy version was never approved is refused'
);

select is(
  (select refused.outcome from private.request_sourcing_run(
    '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
    '00000000-0000-4000-8000-000000014831', pg_catalog.gen_random_uuid(),
    0, 300, null, 'r-stale-version', pg_catalog.gen_random_uuid()
  ) as refused),
  'conflict',
  'a version id that does not match the strategy''s current approved version is a conflict'
);

select is(
  (select refused.outcome from private.request_sourcing_run(
    '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
    '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-000000014871',
    99, 300, null, 'r-stale-lock', pg_catalog.gen_random_uuid()
  ) as refused),
  'conflict',
  'a stale lock version is a conflict'
);

select is(
  (
    select created.outcome || ':' || created.run_number::text
      || ':' || (created.job_id is not null)::text
    from private.request_sourcing_run(
      '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
      '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-000000014871',
      0, 300, '{"filters":{}}'::jsonb, 'r-created', pg_catalog.gen_random_uuid()
    ) as created
  ),
  'created:1:true',
  'an approved-and-current version with the right lock creates the first run'
);

select is(
  (
    select replayed.outcome || ':' || replayed.was_replayed::text
    from private.request_sourcing_run(
      '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
      '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-000000014871',
      0, 300, '{"filters":{}}'::jsonb, 'r-created', pg_catalog.gen_random_uuid()
    ) as replayed
  ),
  'replayed:true',
  'replaying the same idempotency key returns the original run rather than creating another'
);

select is(
  (select refused.outcome from private.request_sourcing_run(
    '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
    '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-000000014871',
    0, 300, null, 'r-run-active', pg_catalog.gen_random_uuid()
  ) as refused),
  'run_active',
  'a second request while the first run is still queued is refused'
);

select ok(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_runs as run_row
    where run_row.role_id = '00000000-0000-4000-8000-000000014831'
  ) = 1,
  'exactly one run row exists for the Role after the replay and the active refusal'
);

-- ---------------------------------------------------------------------------
-- claim_sourcing_run: the never-retry machinery
-- ---------------------------------------------------------------------------

select is(
  (select refused.outcome from private.claim_sourcing_run(pg_catalog.gen_random_uuid()) as refused),
  'not_found',
  'claiming an unknown job is refused'
);

select job_run_id from app.sourcing_runs
where role_id = '00000000-0000-4000-8000-000000014831'
\gset main_run_

select is(
  (
    select claimed.outcome || ':' || (claimed.claim_token is not null)::text
      || ':' || (claimed.spec_json is not null)::text
    from private.claim_sourcing_run(:'main_run_job_run_id'::uuid) as claimed
  ),
  'claimed:true:true',
  'claiming a queued run leases it with a token and the pinned spec'
);

select is(
  (select status from app.sourcing_runs where role_id = '00000000-0000-4000-8000-000000014831'),
  'running',
  'claiming moves the run from queued to running'
);

select is(
  (select busy.outcome from private.claim_sourcing_run(:'main_run_job_run_id'::uuid) as busy),
  'busy',
  'claiming an already-leased job again is refused as busy'
);

-- Force the lease into the past to simulate an attempt whose worker died
-- mid-search without ever completing or failing it.
update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = :'main_run_job_run_id'::uuid;

select is(
  (select abandoned.outcome from private.claim_sourcing_run(:'main_run_job_run_id'::uuid) as abandoned),
  'abandoned',
  'a job whose lease has expired is never reclaimed -- it is settled failed instead'
);

select is(
  (select status || ':' || error_code from app.job_runs where id = :'main_run_job_run_id'::uuid),
  'failed:workflow_retries_exhausted',
  'the abandoned job settles failed with the retries-exhausted code'
);

select is(
  (select status || ':' || failure_code from app.sourcing_runs where role_id = '00000000-0000-4000-8000-000000014831'),
  'failed:workflow_retries_exhausted',
  'the abandoned run settles failed alongside its job'
);

select is(
  (select again.outcome from private.claim_sourcing_run(:'main_run_job_run_id'::uuid) as again),
  'already_settled',
  'claiming the same job again after it settled is idempotent'
);

-- ---------------------------------------------------------------------------
-- Lazy recovery: a new request supersedes the settled run cleanly
-- ---------------------------------------------------------------------------

select is(
  (
    select recovered.outcome || ':' || recovered.run_number::text
      || ':' || recovered.was_replayed::text
    from private.request_sourcing_run(
      '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
      '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-000000014871',
      0, 300, null, 'r-second', pg_catalog.gen_random_uuid()
    ) as recovered
  ),
  'created:2:false'::text,
  'a fresh request after the abandoned run settled creates the Role''s next run number'
);

select job_run_id from app.sourcing_runs
where role_id = '00000000-0000-4000-8000-000000014831' and run_number = 2
\gset second_run_

select claim_token, run_id from private.claim_sourcing_run(:'second_run_job_run_id'::uuid)
\gset second_claim_

-- ---------------------------------------------------------------------------
-- persist_sourcing_run_chunk: eligibility precedence, identity conflict,
-- and idempotent replay
-- ---------------------------------------------------------------------------

select is(
  (
    select stale.outcome
    from private.persist_sourcing_run_chunk(
      :'second_run_job_run_id'::uuid, pg_catalog.gen_random_uuid(),
      '[{"providerRank":1,"providerPersonId":"crust-1","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Jane Doe","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"Jane Doe"},"contentChecksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]'::jsonb
    ) as stale
  ),
  'stale',
  'a chunk write with the wrong claim token is refused'
);

-- Pre-existing Candidacy for the same Role/person makes the second row a
-- duplicate; a Company suppression makes the third row suppressed. Each
-- Person carries the exact LinkedIn identifier the matching chunk row below
-- resolves by, so the row lands on this Person rather than a fresh one.
insert into app.people (id, full_name, current_headline)
values ('00000000-0000-4000-8000-0000000148d1', 'Existing Candidate', 'Already a candidate');
update app.people set first_name='Existing Multi',last_name='Candidate' where id='00000000-0000-4000-8000-0000000148d1';

insert into app.person_identifiers (
  person_id, kind, provider_connection_id, raw_value, normalized_value,
  is_primary, first_seen_at, last_seen_at
) values (
  '00000000-0000-4000-8000-0000000148d1', 'linkedin_url', null,
  'https://www.linkedin.com/in/existing-candidate', 'https://www.linkedin.com/in/existing-candidate',
  true, pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()
);

select outcome from private.open_candidacy(
  '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-0000000148d1',
  'system', null, null, null, null, 'sourcing_run_result', pg_catalog.gen_random_uuid(),
  pg_catalog.transaction_timestamp(), pg_catalog.gen_random_uuid(), '{}'::jsonb
) \gset preexisting_

insert into app.people (id, full_name, current_headline)
values ('00000000-0000-4000-8000-0000000148d2', 'Suppressed Candidate', 'Suppressed');

insert into app.person_identifiers (
  person_id, kind, provider_connection_id, raw_value, normalized_value,
  is_primary, first_seen_at, last_seen_at
) values (
  '00000000-0000-4000-8000-0000000148d2', 'linkedin_url', null,
  'https://www.linkedin.com/in/suppressed-candidate', 'https://www.linkedin.com/in/suppressed-candidate',
  true, pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()
);

insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values (
  '00000000-0000-4000-8000-0000000148d3', '00000000-0000-4000-8000-000000014821',
  '00000000-0000-4000-8000-0000000148d2', 'client_dnc', 'cpl_manual', true,
  'member', '00000000-0000-4000-8000-000000014811'
);

select outcome, persisted_count, identity_conflict_count
from private.persist_sourcing_run_chunk(
  :'second_run_job_run_id'::uuid, :'second_claim_claim_token'::uuid,
  ('[' ||
    '{"providerRank":1,"providerPersonId":"crust-new-1","linkedinUrl":"https://www.linkedin.com/in/new-candidate","firstName":null,"lastName":null,"fullName":"New Candidate","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"New Candidate"},"contentChecksum":"1111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}},' ||
    '{"providerRank":2,"providerPersonId":null,"linkedinUrl":"https://www.linkedin.com/in/existing-candidate","firstName":"Existing","lastName":"Candidate","fullName":"Existing Candidate","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"Existing Candidate"},"contentChecksum":"2222222222222222222222222222222222222222222222222222222222222222","matchRank":2,"matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}},' ||
    '{"providerRank":3,"providerPersonId":null,"linkedinUrl":"https://www.linkedin.com/in/suppressed-candidate","firstName":null,"lastName":null,"fullName":"Suppressed Candidate","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"Suppressed Candidate"},"contentChecksum":"3333333333333333333333333333333333333333333333333333333333333333","matchRank":3,"matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}}' ||
  ']')::jsonb
) \gset chunk1_
select is((select first_name||'|'||last_name from app.people where id='00000000-0000-4000-8000-0000000148d1'),
 'Existing Multi|Candidate','rediscovery preserves existing structured names over derived source parts');
select is((select person.first_name||'|'||person.last_name from app.people person
 join app.person_identifiers identifier on identifier.person_id=person.id
 where identifier.kind='provider_person_id' and identifier.normalized_value='crust-new-1'),
 'New|Candidate','full-name-only worker persistence populates canonical name parts');


-- A true identity conflict needs a row whose provider id and LinkedIn url
-- each already resolve to a DIFFERENT existing person: 148d1 (the
-- pre-existing Candidacy above) gains a provider id, a fresh Person gains
-- the LinkedIn url, and one row below claims both.
insert into app.people (id, full_name, current_headline)
values ('00000000-0000-4000-8000-0000000148d4', 'Conflict Target', 'Conflict target');

insert into app.person_identifiers (
  person_id, kind, provider_connection_id, raw_value, normalized_value,
  is_primary, first_seen_at, last_seen_at
)
select
  '00000000-0000-4000-8000-0000000148d1', 'provider_person_id', connection.id,
  'crust-conflict-a', 'crust-conflict-a', true, pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp()
from app.provider_connections as connection
where connection.provider = 'crust' and connection.scope_type = 'global';

insert into app.person_identifiers (
  person_id, kind, provider_connection_id, raw_value, normalized_value,
  is_primary, first_seen_at, last_seen_at
) values (
  '00000000-0000-4000-8000-0000000148d4', 'linkedin_url', null,
  'https://www.linkedin.com/in/conflict-two', 'https://www.linkedin.com/in/conflict-two',
  true, pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()
);

select outcome, persisted_count, identity_conflict_count
from private.persist_sourcing_run_chunk(
  :'second_run_job_run_id'::uuid, :'second_claim_claim_token'::uuid,
  '[{"providerRank":4,"providerPersonId":"crust-conflict-a","linkedinUrl":"https://www.linkedin.com/in/conflict-two","firstName":null,"lastName":null,"fullName":"Conflicted","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"Conflicted"},"contentChecksum":"5555555555555555555555555555555555555555555555555555555555555555","matchRank":4,"matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}}]'::jsonb
) \gset chunk2_

select is(
  :'chunk1_persisted_count'::integer || ':' || :'chunk1_identity_conflict_count'::integer
    || ':' || :'chunk2_persisted_count'::integer || ':' || :'chunk2_identity_conflict_count'::integer,
  '3:0:0:1',
  'the first chunk persists all three rows and the fourth row''s true identity conflict is counted, not persisted'
);

select is(
  (
    select pg_catalog.array_agg(
      result_row.provider_rank::text || ':' || result_row.eligibility
        || ':' || (result_row.candidacy_id is not null)::text
      order by result_row.provider_rank
    )
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = :'second_claim_run_id'::uuid
  ),
  array[
    '1:eligible:true', '2:duplicate:false', '3:suppressed:false'
  ]::text[],
  'eligibility precedence: a pre-existing Candidacy and an active suppression both exclude, and only a genuinely new match opens one'
);

-- Replaying the exact same first chunk writes nothing new.
select outcome, persisted_count, identity_conflict_count
from private.persist_sourcing_run_chunk(
  :'second_run_job_run_id'::uuid, :'second_claim_claim_token'::uuid,
  ('[' ||
    '{"providerRank":1,"providerPersonId":"crust-new-1","linkedinUrl":"https://www.linkedin.com/in/new-candidate","firstName":null,"lastName":null,"fullName":"New Candidate","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"New Candidate"},"contentChecksum":"1111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":null,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}}' ||
  ']')::jsonb
) \gset replay_

select is(
  :'replay_outcome'::text || ':' || :'replay_persisted_count'::integer,
  'persisted:0',
  'a replayed chunk carrying a row already at its provider_rank persists nothing new'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = :'second_claim_run_id'::uuid
  ),
  3,
  'the replay left exactly the three originally-persisted rows in place -- the conflicted fourth was never a row'
);

-- ---------------------------------------------------------------------------
-- complete_sourcing_run: net_new_count is derived, never trusted
-- ---------------------------------------------------------------------------

select outcome, run_id, net_new_count
from private.complete_sourcing_run(
  :'second_run_job_run_id'::uuid, :'second_claim_claim_token'::uuid, 5, 1, 1500
) \gset completed_

select is(
  :'completed_outcome'::text || ':' || :'completed_net_new_count'::integer,
  'completed:1',
  'completion derives net_new_count from the one persisted eligible row, ignoring any other figure'
);

select is(
  (select status || ':' || returned_count || ':' || credits_used_milli::text from app.sourcing_runs where id = :'completed_run_id'::uuid),
  'completed:5:1500',
  'the run row itself stores the returned count and the reported credits'
);

-- A successful completion clears the claim token, so a second call carrying
-- the original one is refused as stale rather than treated as a replay: the
-- only door that can legitimately reach the succeeded branch is a claim this
-- run's own worker attempt never issued.
select is(
  (
    select stale_again.outcome
    from private.complete_sourcing_run(
      :'second_run_job_run_id'::uuid, :'second_claim_claim_token'::uuid, 5, 1, 1500
    ) as stale_again
  ),
  'stale',
  'completing an already-completed run again with its now-cleared token is refused as stale'
);

-- ---------------------------------------------------------------------------
-- fail_sourcing_run: the allow-list
-- ---------------------------------------------------------------------------

select throws_ok(
  $$select outcome from private.fail_sourcing_run(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
    'workflow_retries_exhausted', null
  )$$,
  '22023',
  null,
  'fail_sourcing_run refuses the dead-letter-only code: it is never a direct failure'
);

-- Role 14831 already has its one thread (14861); the rolling-compatibility
-- run door below resolves it.
select created.job_id, created.run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
  '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-000000014871',
  null, 300, null, 'r-third', pg_catalog.gen_random_uuid()
) as created \gset third_

select claim_token from private.claim_sourcing_run(:'third_job_id'::uuid) \gset third_claim_

select outcome from private.fail_sourcing_run(
  :'third_job_id'::uuid, :'third_claim_claim_token'::uuid,
  'provider_credits_exhausted', 200
) \gset failed_

select is(:'failed_outcome'::text, 'failed'::text, 'a named terminal failure code settles the run failed');

select is(
  (select status || ':' || failure_code || ':' || credits_used_milli::text from app.sourcing_runs where id = :'third_run_id'::uuid),
  'failed:provider_credits_exhausted:200',
  'the failure code and reported credits are recorded on the run row'
);

-- ---------------------------------------------------------------------------
-- dead_letter_sourcing_run
-- ---------------------------------------------------------------------------

select created.job_id, created.run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
  '00000000-0000-4000-8000-000000014831', '00000000-0000-4000-8000-000000014871',
  null, 300, null, 'r-fourth', pg_catalog.gen_random_uuid()
) as created \gset fourth_

select claim_token from private.claim_sourcing_run(:'fourth_job_id'::uuid) \gset fourth_claim_

select is(
  (select busy.outcome from private.dead_letter_sourcing_run(:'fourth_job_id'::uuid) as busy),
  'busy',
  'dead-lettering a job whose lease is still live is refused as busy'
);

update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = :'fourth_job_id'::uuid;

select is(
  (select settled.outcome from private.dead_letter_sourcing_run(:'fourth_job_id'::uuid) as settled),
  'dead_lettered',
  'a job past its lease is dead-lettered'
);

select is(
  (select status || ':' || failure_code from app.sourcing_runs where id = :'fourth_run_id'::uuid),
  'failed:workflow_retries_exhausted',
  'the dead-lettered run is terminalized with the retries-exhausted code'
);

select is(
  (select replayed.outcome from private.dead_letter_sourcing_run(:'fourth_job_id'::uuid) as replayed),
  'replayed',
  'dead-lettering an already-settled job replays rather than re-terminalizing'
);

select is(
  (select notfound.outcome from private.dead_letter_sourcing_run(pg_catalog.gen_random_uuid()) as notfound),
  'not_found',
  'dead-lettering an unknown job is refused'
);

-- ---------------------------------------------------------------------------
-- load_sourcing_run_results_page: keyset pages over the completed run
-- ---------------------------------------------------------------------------

select is(
  (
    select empty.outcome
    from private.load_sourcing_run_results_page(
      '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
      '00000000-0000-4000-8000-000000014832', null, null, 50
    ) as empty
  ),
  'no_completed_run',
  'a Role with no completed crust_search run reads as an honest empty state'
);

select is(
  (
    select pg_catalog.array_agg((row_json ->> 'providerRank')::integer order by (row_json ->> 'providerRank')::integer)::text
      || ':' || pg_catalog.bool_and(has_previous) || ':' || pg_catalog.bool_and(has_next)
    from private.load_sourcing_run_results_page(
      '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
      '00000000-0000-4000-8000-000000014831', null, null, 2
    )
  ),
  '{1,2}:false:true',
  'the first two-row page of three total has no previous page and one further page'
);

select is(
  (
    select pg_catalog.array_agg((row_json ->> 'providerRank')::integer order by (row_json ->> 'providerRank')::integer)::text
      || ':' || pg_catalog.bool_and(has_previous) || ':' || pg_catalog.bool_and(has_next)
    from private.load_sourcing_run_results_page(
      '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
      '00000000-0000-4000-8000-000000014831', 2, null, 2
    )
  ),
  '{3}:true:false',
  'the second page keys off the first page''s last rank, holds the remaining row, and reports a previous page but no further one'
);

select is(
  (
    select (row_json ->> 'providerRank')::text || ':' || has_previous::text || ':' || has_next::text
    from private.load_sourcing_run_results_page(
      '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
      '00000000-0000-4000-8000-000000014831', null, 2, 2
    )
  ),
  '1:false:true',
  'paging backward from rank 2 returns rank 1 and reports a further page ahead'
);

select is(
  (
    select run_status::text || ':' || returned_count::text || ':' || net_new_count::text
    from private.load_sourcing_run_results_page(
      '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
      '00000000-0000-4000-8000-000000014831', null, null, 50
    )
    limit 1
  ),
  'completed:5:1',
  'the run summary is duplicated across every row of its page'
);

-- ---------------------------------------------------------------------------
-- load_sourcing_workspace: latest_run_json reports the newest run of any status
-- ---------------------------------------------------------------------------

select is(
  (
    select (latest_run_json ->> 'status') || ':' || (latest_run_json ->> 'runNumber')
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000014811', '00000000-0000-4000-8000-000000014801',
      '00000000-0000-4000-8000-000000014831'
    )
  ),
  'failed:4',
  'the workspace reports the Role''s newest run by number regardless of its outcome'
);

select * from finish();
rollback;
