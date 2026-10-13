-- PRO-350: the calibration label sample. private.draw_sourcing_label_samples
-- draws up to N rows per kind from a completed run, the guard trigger owns the
-- retention rule the labelling door (PRO-351) relies on, and the filtered
-- snapshot redaction honours retain_until.
begin;

select plan(47);

grant provena_worker to postgres with inherit false, set true;

-- ---------------------------------------------------------------------------
-- Structure, privileges and the revision row
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261012150700'
      and revision.minimum_runtime_revision = '20261012150000'
      and revision.release_sha is null
  ),
  'the label samples revision is additive over the retired review skip floor'
);

select has_function(
  'private', 'draw_sourcing_label_samples',
  array['integer', 'integer', 'timestamp with time zone'],
  'the draw door exists'
);
select has_function(
  'private', 'sourcing_label_sample_retain_until',
  array['timestamp with time zone', 'timestamp with time zone'],
  'the retention rule helper exists'
);
select has_function(
  'private', 'protect_sourcing_label_sample', array[]::text[],
  'the guard trigger function exists'
);

select function_privs_are(
  'private', 'draw_sourcing_label_samples',
  array['integer', 'integer', 'timestamp with time zone'],
  'provena_worker', array['EXECUTE'], 'the worker runtime can call the draw door'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from (values ('provena_web'), ('authenticated'), ('anon'), ('provena_backup'))
      as denied_role(role_name)
    where pg_catalog.has_function_privilege(
      denied_role.role_name,
      'private.draw_sourcing_label_samples(integer,integer,timestamp with time zone)',
      'execute'
    )
  ),
  0,
  'no other role can call the draw door'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from (values ('provena_web'), ('provena_worker'), ('authenticated'), ('anon'),
      ('provena_backup')) as denied_role(role_name)
    cross join (values
      ('private.sourcing_label_sample_retain_until(timestamp with time zone,timestamp with time zone)'),
      ('private.protect_sourcing_label_sample()')
    ) as helper(signature)
    where pg_catalog.has_function_privilege(denied_role.role_name, helper.signature, 'execute')
  ),
  0,
  'no runtime or backup role can call the retention helper or the guard trigger function'
);

select ok(
  (
    select relation.relrowsecurity
    from pg_catalog.pg_class as relation
    where relation.oid = 'app.sourcing_label_samples'::pg_catalog.regclass
  ),
  'row-level security is enabled on the sample table'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_class as relation
    cross join lateral (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
    cross join lateral (values ('select'), ('insert'), ('update'), ('delete'))
      as privilege(privilege_name)
    where relation.oid = 'app.sourcing_label_samples'::pg_catalog.regclass
      and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)
  ),
  0,
  'runtime roles hold no privilege on the sample table'
);
select is(
  (
    select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
    from pg_catalog.pg_policy as policy
    where policy.polrelid = 'app.sourcing_label_samples'::pg_catalog.regclass
  ),
  array['backup_select', 'sourcing_label_samples_dataset_reader_select'],
  'only the backup and dataset reader read policies exist on the sample table'
);
select ok(
  pg_catalog.has_table_privilege('provena_backup', 'app.sourcing_label_samples', 'select'),
  'the backup role can read the sample table'
);
select ok(
  exists (
    select 1
    from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.sourcing_runs'::pg_catalog.regclass
      and column_row.attname = 'label_samples_drawn_at'
      and column_row.attnum > 0
      and not column_row.attisdropped
      and not column_row.attnotnull
  ),
  'sourcing_runs carries a nullable label_samples_drawn_at marker'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one active Role, a checklist strategy and a completed run with
-- 8 hidden, 2 near-miss and 2 match rows
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000019401');

set local role provena_migrator;

select is(
  private.sourcing_label_sample_retain_until(
    '2026-01-01 00:00:00+00'::timestamptz, null
  ),
  '2026-06-30 00:00:00+00'::timestamptz,
  'an unlabelled sample is retained 180 days after the draw'
);
select is(
  private.sourcing_label_sample_retain_until(
    '2026-01-01 00:00:00+00'::timestamptz, '2026-01-11 00:00:00+00'::timestamptz
  ),
  '2026-02-10 00:00:00+00'::timestamptz,
  'a sample labelled early is retained 30 days after the label'
);
select is(
  private.sourcing_label_sample_retain_until(
    '2026-01-01 00:00:00+00'::timestamptz, '2026-06-20 00:00:00+00'::timestamptz
  ),
  '2026-06-30 00:00:00+00'::timestamptz,
  'a sample labelled late keeps the earlier 180 day bound'
);

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000019402',
  '00000000-0000-4000-8000-000000019401',
  'label-samples-fixture@example.test',
  'Label Samples CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000019403',
  'Label Samples Fixture',
  'label-samples-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000019402'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000019404',
  '00000000-0000-4000-8000-000000019403',
  'Label Samples Role',
  'active'::app.role_status,
  'America/New_York',
  '00000000-0000-4000-8000-000000019402'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000019405',
  '00000000-0000-4000-8000-000000019404'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000019406',
  '00000000-0000-4000-8000-000000019405',
  1, 'human_edit'::app.brain_version_source, 1,
  'label-samples-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000019402'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000019406',
  latest_approved_version_id = '00000000-0000-4000-8000-000000019406'
where id = '00000000-0000-4000-8000-000000019405';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000019407',
  '00000000-0000-4000-8000-000000019404',
  '00000000-0000-4000-8000-000000019408',
  '00000000-0000-4000-8000-000000019408'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000019408',
  '00000000-0000-4000-8000-000000019407',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000019406',
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme',
  'No preferences yet',
  'Synthetic label samples checklist fixture.',
  '00000000-0000-4000-8000-000000019402'
);

select outcome, run_id, job_id, run_number
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000019402', '00000000-0000-4000-8000-000000019401',
  '00000000-0000-4000-8000-000000019404', '00000000-0000-4000-8000-000000019408',
  0, 100, null, 'r-label-samples', pg_catalog.gen_random_uuid(),
  50, 30000
) \gset request_

select is(:'request_outcome'::text, 'created', 'the checklist strategy admits a run request');

select claim_token, run_id, page_id
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 1)
\gset claim_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'claim_page_id'::uuid
) \gset dispatch_

-- Provider ranks 1-8 are hidden, 9-10 near-miss, 11-12 match.
select pg_catalog.jsonb_agg(
  pg_catalog.jsonb_build_object(
    'providerRank', series.n,
    'providerPersonId', 'crust-label-' || series.n::text,
    'linkedinUrl', null,
    'firstName', 'Sample',
    'lastName', 'Candidate ' || series.n::text,
    'fullName', 'Sample Candidate ' || series.n::text,
    'headline', null,
    'currentTitle', null,
    'currentCompanyName', null,
    'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object(
      'schemaVersion', 4, 'fullName', 'Sample Candidate ' || series.n::text),
    'contentChecksum', 'c' || pg_catalog.lpad(series.n::text, 63, '0'),
    'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
    'band', case when series.n <= 8 then 'hidden'
      when series.n <= 10 then 'near_miss' else 'match' end,
    'checklistEvidence', '{"schemaVersion":1,"closeness":0.5,"requirements":[{"id":"r1","status":"near","closeness":0.5,"evidence":{"employer":"Acme","months":10,"promotions":0,"truncated":false}}]}'::jsonb
  ) || case
    when series.n <= 8 then '{}'::jsonb
    when series.n <= 10 then pg_catalog.jsonb_build_object(
      'matchRank', series.n - 6, 'matchScore', 80)
    else pg_catalog.jsonb_build_object('matchRank', series.n - 10, 'matchScore', 92.5)
  end
  order by series.n
) as chunk_rows
from pg_catalog.generate_series(1, 12) as series(n)
\gset

select outcome, persisted_count, identity_conflict_count
from private.persist_sourcing_run_chunk(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'chunk_rows'::jsonb
) \gset chunk_

select is(
  :'chunk_outcome'::text || ':' || :'chunk_persisted_count'::integer,
  'persisted:12',
  'all twelve rows persist'
);

select outcome
from private.settle_sourcing_run_page(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'claim_page_id'::uuid,
  'persisted', 12, 1500, null, 'provider_exhausted', 12, null,
  '[{"id":"r1","passedCount":1}]'::jsonb
) \gset settle_

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 2)
\gset stop_

select outcome
from private.complete_sourcing_run(
  :'request_job_id'::uuid, :'stop_claim_token'::uuid, 0, 0, null,
  :'stop_stop_reason'::text
) \gset completed_

select is(:'completed_outcome'::text, 'completed', 'the checklist run completes with no judgement pass');

select pg_catalog.transaction_timestamp() as t0 \gset

select
  (select pg_catalog.count(*) from app.candidacies) as candidacy_count,
  (select pg_catalog.count(*) from app.sourcing_run_results) as result_count
\gset before_

-- Rank the hidden rows the way the door does so the test can name the first
-- one, whose snapshot is redacted before the draw.
select result.id as first_hidden_id, result.profile_snapshot_id as first_hidden_snapshot_id
from app.sourcing_run_results as result
where result.sourcing_run_id = :'claim_run_id'::uuid and result.band = 'hidden'
order by pg_catalog.md5(result.sourcing_run_id::text || ':' || result.id::text), result.id
limit 1
\gset

update app.person_profile_snapshots
set profile_json = '{"redacted":true}'::jsonb, profile_redacted_at = :'t0'::timestamptz
where id = :'first_hidden_snapshot_id'::uuid;

-- A decided match is not an undecided one.
select result.id as approved_match_id
from app.sourcing_run_results as result
where result.sourcing_run_id = :'claim_run_id'::uuid and result.band = 'match'
order by result.match_rank
limit 1
\gset

update app.sourcing_run_results
set review_disposition = 'approved'
where id = :'approved_match_id'::uuid;

-- ---------------------------------------------------------------------------
-- The draw door
-- ---------------------------------------------------------------------------

reset role;
set local role provena_worker;

select throws_ok(
  pg_catalog.format(
    $sql$select * from private.draw_sourcing_label_samples(0, 5, %L::timestamptz)$sql$, :'t0'
  ),
  '22023', 'Sourcing label sample draw input is invalid.',
  'a zero batch size is refused'
);
select throws_ok(
  pg_catalog.format(
    $sql$select * from private.draw_sourcing_label_samples(10, 0, %L::timestamptz)$sql$, :'t0'
  ),
  '22023', 'Sourcing label sample draw input is invalid.',
  'a zero sample size is refused'
);
select throws_ok(
  $sql$select * from private.draw_sourcing_label_samples(10, 5, null)$sql$,
  '22023', 'Sourcing label sample draw input is invalid.',
  'a null clock is refused'
);

select runs_drawn, samples_drawn
from private.draw_sourcing_label_samples(10, 5, :'t0'::timestamptz)
\gset draw_

select is(
  :'draw_runs_drawn'::integer || ':' || :'draw_samples_drawn'::integer,
  '1:8',
  'the draw stamps the one completed run and takes five hidden, two near-miss and one undecided match sample'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.string_agg(
      sample.sample_kind || '=' || sample.kind_count::text, ',' order by sample.sample_kind)
    from (
      select sample_row.sample_kind, pg_catalog.count(*) as kind_count
      from app.sourcing_label_samples as sample_row
      group by sample_row.sample_kind
    ) as sample
  ),
  'hidden_random=5,match_undecided=1,near_miss_random=2',
  'samples are capped per kind and an approved match is not sampled'
);

select is(
  (
    select pg_catalog.array_agg(sample.sourcing_run_result_id order by sample.sourcing_run_result_id)
    from app.sourcing_label_samples as sample
    where sample.sample_kind = 'hidden_random'
  ),
  (
    select pg_catalog.array_agg(picked.id order by picked.id)
    from (
      select result.id
      from app.sourcing_run_results as result
      join app.person_profile_snapshots as snapshot on snapshot.id = result.profile_snapshot_id
      where result.sourcing_run_id = :'claim_run_id'::uuid
        and result.band = 'hidden'
        and snapshot.id <> :'first_hidden_snapshot_id'::uuid
      order by pg_catalog.md5(result.sourcing_run_id::text || ':' || result.id::text), result.id
      limit 5
    ) as picked
  ),
  'the hidden sample is the first five by md5 order after the redacted snapshot is skipped'
);

select ok(
  not exists (
    select 1 from app.sourcing_label_samples as sample
    where sample.sourcing_run_result_id = :'first_hidden_id'::uuid
  ),
  'a row whose profile snapshot is already redacted is never sampled'
);

select ok(
  not exists (
    select 1 from app.sourcing_label_samples as sample
    where sample.sourcing_run_result_id = :'approved_match_id'::uuid
  ),
  'an approved match is not a match_undecided sample'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_label_samples as sample
    where sample.drawn_at = :'t0'::timestamptz
      and sample.retain_until = :'t0'::timestamptz + interval '180 days'
      and sample.labelled_at is null
      and sample.draw_seed = sample.sourcing_run_id::text
      and sample.sourcing_run_id = :'claim_run_id'::uuid
  ),
  8,
  'every sample records the draw time, a 180 day retention, the run id as seed and no label'
);

select is(
  (select label_samples_drawn_at from app.sourcing_runs where id = :'claim_run_id'::uuid),
  :'t0'::timestamptz,
  'the run carries the draw marker'
);

select is(
  (
    (select pg_catalog.count(*) from app.candidacies) = :'before_candidacy_count'::bigint
    and (select pg_catalog.count(*) from app.sourcing_run_results) = :'before_result_count'::bigint
    and not exists (
      select 1
      from app.sourcing_run_results as result
      join app.sourcing_label_samples as sample on sample.sourcing_run_result_id = result.id
      where result.band = 'hidden' and result.candidacy_id is not null
    )
  ),
  true,
  'the draw creates no Candidacy and writes no sourcing_run_results row'
);

reset role;
set local role provena_worker;

select runs_drawn, samples_drawn
from private.draw_sourcing_label_samples(10, 5, :'t0'::timestamptz + interval '1 hour')
\gset replay_

select is(
  :'replay_runs_drawn'::integer || ':' || :'replay_samples_drawn'::integer,
  '0:0',
  'a second draw finds the marker set and writes nothing'
);

reset role;
set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer from app.sourcing_label_samples),
  8,
  'a replayed draw leaves the sample set untouched'
);

-- ---------------------------------------------------------------------------
-- Table constraints and the guard trigger
-- ---------------------------------------------------------------------------

select throws_ok(
  pg_catalog.format(
    $sql$insert into app.sourcing_label_samples (
      sourcing_run_id, sourcing_run_result_id, role_id, person_id,
      profile_snapshot_id, strategy_version_id, sample_kind, draw_seed, drawn_at, retain_until
    )
    select sourcing_run_id, id, role_id, %L::uuid, profile_snapshot_id,
      strategy_version_id, 'hidden_random', 'seed', %L::timestamptz, %L::timestamptz
    from app.sourcing_run_results where id = %L::uuid$sql$,
    pg_catalog.gen_random_uuid(), :'t0', :'t0'::timestamptz + interval '1 day',
    :'approved_match_id'
  ),
  '23503', null,
  'a sample that disagrees with its result provenance is refused'
);

select throws_ok(
  pg_catalog.format(
    $sql$insert into app.sourcing_label_samples (
      sourcing_run_id, sourcing_run_result_id, role_id, person_id,
      profile_snapshot_id, strategy_version_id, sample_kind, draw_seed, drawn_at, retain_until
    )
    select sourcing_run_id, id, role_id, person_id, profile_snapshot_id,
      strategy_version_id, 'something_else', 'seed', %L::timestamptz, %L::timestamptz
    from app.sourcing_run_results where id = %L::uuid$sql$,
    :'t0', :'t0'::timestamptz + interval '1 day', :'approved_match_id'
  ),
  '23514', null,
  'a sample kind outside the three kinds is refused'
);

select throws_ok(
  $sql$delete from app.sourcing_label_samples$sql$,
  '55000', 'Sourcing label samples are append-only.',
  'a sample cannot be deleted'
);

select throws_ok(
  $sql$update app.sourcing_label_samples set sample_kind = 'near_miss_random'$sql$,
  '55000', 'Sourcing label samples are append-only.',
  'a sample cannot change its kind'
);

select throws_ok(
  $sql$update app.sourcing_label_samples set drawn_at = drawn_at + interval '1 day'$sql$,
  '55000', 'Sourcing label samples are append-only.',
  'a sample cannot change its draw time'
);

select id as labelled_sample_id, profile_snapshot_id as labelled_snapshot_id
from app.sourcing_label_samples
where sample_kind = 'hidden_random'
order by sourcing_run_result_id
limit 1
\gset

update app.sourcing_label_samples
set retain_until = retain_until + interval '1 day'
where id = :'labelled_sample_id'::uuid;

select is(
  (select retain_until from app.sourcing_label_samples where id = :'labelled_sample_id'::uuid),
  :'t0'::timestamptz + interval '180 days',
  'retain_until can never be extended'
);

-- ---------------------------------------------------------------------------
-- Redaction honours retain_until
-- ---------------------------------------------------------------------------

select redacted_count
from private.redact_expired_filtered_profile_snapshots(
  100, :'t0'::timestamptz + interval '31 days'
) \gset day31_

select is(
  :'day31_redacted_count'::integer,
  2,
  'on day 31 only the two unsampled hidden snapshots are redacted'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_label_samples as sample
    join app.person_profile_snapshots as snapshot on snapshot.id = sample.profile_snapshot_id
    where sample.sample_kind = 'hidden_random' and snapshot.profile_redacted_at is null
  ),
  5,
  'all five sampled hidden snapshots survive day 31 with their profiles intact'
);

update app.sourcing_label_samples
set labelled_at = :'t0'::timestamptz + interval '10 days'
where id = :'labelled_sample_id'::uuid and labelled_at is null;

select is(
  (select retain_until from app.sourcing_label_samples where id = :'labelled_sample_id'::uuid),
  :'t0'::timestamptz + interval '40 days',
  'labelling shortens retain_until to 30 days after the label'
);

select throws_ok(
  pg_catalog.format(
    $sql$update app.sourcing_label_samples set labelled_at = %L::timestamptz where id = %L::uuid$sql$,
    :'t0'::timestamptz + interval '12 days', :'labelled_sample_id'
  ),
  '55000', 'A labelled sample cannot be relabelled.',
  'a labelled sample cannot be relabelled'
);

select throws_ok(
  pg_catalog.format(
    $sql$update app.sourcing_label_samples set labelled_at = %L::timestamptz
      where id = (select id from app.sourcing_label_samples
        where sample_kind = 'near_miss_random' limit 1)$sql$,
    :'t0'::timestamptz - interval '1 day'
  ),
  '23514', null,
  'a label cannot predate the draw'
);

select redacted_count
from private.redact_expired_filtered_profile_snapshots(
  100, :'t0'::timestamptz + interval '41 days'
) \gset day41_

select is(
  :'day41_redacted_count'::integer,
  1,
  'after the label window exactly the labelled sample snapshot is redacted'
);

select is(
  (
    select snapshot.profile_json::text
    from app.person_profile_snapshots as snapshot
    where snapshot.id = :'labelled_snapshot_id'::uuid
  ),
  '{"redacted": true}',
  'the labelled snapshot is the content-free marker'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_label_samples as sample
    join app.person_profile_snapshots as snapshot on snapshot.id = sample.profile_snapshot_id
    where sample.sample_kind = 'hidden_random' and snapshot.profile_redacted_at is null
  ),
  4,
  'the four unlabelled sampled snapshots still survive'
);

select redacted_count
from private.redact_expired_filtered_profile_snapshots(
  100, :'t0'::timestamptz + interval '181 days'
) \gset day181_

select is(
  :'day181_redacted_count'::integer,
  4,
  'once retain_until has elapsed the remaining sampled snapshots are redacted'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_label_samples as sample
    join app.person_profile_snapshots as snapshot on snapshot.id = sample.profile_snapshot_id
    where sample.sample_kind = 'hidden_random' and snapshot.profile_redacted_at is null
  ),
  0,
  'no sampled hidden snapshot keeps its profile after the retention window'
);

select * from finish();
rollback;
