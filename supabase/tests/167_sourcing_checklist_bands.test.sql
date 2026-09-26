-- S1 (PRO-300): checklist versions with code-checked requirements and
-- Match / Near-miss bands. `persist_sourcing_run_chunk`'s new hidden vs.
-- match/near_miss branches, the redaction worker for a filtered-only
-- snapshot, and `load_sourcing_run_results_filtered_page`'s band filter and
-- run-wide Match/Near-miss/Hidden counts are proven here.
begin;

select plan(27);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260925120000'
      and revision.minimum_runtime_revision = '20260925120000'
      and revision.release_sha is null
  ),
  'the checklist bands revision is additive over the sourcing chat web search floor'
);

-- ---------------------------------------------------------------------------
-- New columns
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(
      column_row.attname || ':' || column_row.attnotnull::text
      order by column_row.attname
    )
    from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.sourcing_run_results'::regclass
      and column_row.attname in ('band', 'match_rank')
      and column_row.attnum > 0
      and not column_row.attisdropped
  ),
  array['band:false', 'match_rank:false']::text[],
  'band and match_rank are both nullable -- a hidden row carries neither rank nor evidence'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.candidate_evaluations'::regclass
      and column_row.attname = 'checklist_evidence_json'
      and column_row.attnum > 0
      and not column_row.attisdropped
      and not column_row.attnotnull
  ),
  'candidate_evaluations carries a nullable checklist_evidence_json'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.person_profile_snapshots'::regclass
      and column_row.attname = 'profile_redacted_at'
      and column_row.attnum > 0
      and not column_row.attisdropped
      and not column_row.attnotnull
  ),
  'person_profile_snapshots carries a nullable profile_redacted_at'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one active Role with a checklist strategy version
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000016701');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000016702',
  '00000000-0000-4000-8000-000000016701',
  'checklist-bands-fixture@example.com',
  'Checklist Bands CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000016703',
  'Checklist Bands Fixture',
  'checklist-bands-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000016702'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000016704',
  '00000000-0000-4000-8000-000000016703',
  'Checklist Role',
  'active'::app.role_status,
  'America/New_York',
  '00000000-0000-4000-8000-000000016702'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000016705',
  '00000000-0000-4000-8000-000000016704'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000016706',
  '00000000-0000-4000-8000-000000016705',
  1, 'human_edit'::app.brain_version_source, 1,
  'checklist-bands-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000016702'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000016706',
  latest_approved_version_id = '00000000-0000-4000-8000-000000016706'
where id = '00000000-0000-4000-8000-000000016705';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000016707',
  '00000000-0000-4000-8000-000000016704',
  '00000000-0000-4000-8000-000000016708',
  '00000000-0000-4000-8000-000000016708'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000016708',
  '00000000-0000-4000-8000-000000016707',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000016706',
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme',
  'No preferences yet',
  'Synthetic S1 checklist fixture.',
  '00000000-0000-4000-8000-000000016702'
);

-- S2 (PRO-301): a checklist strategy now always scans, so the request needs
-- its requested-match-count/credit-cap pair, and the search itself runs
-- through claim_sourcing_run_page rather than the legacy single-shot
-- claim_sourcing_run/complete_sourcing_run door.
select outcome, run_id, job_id, run_number
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000016702', '00000000-0000-4000-8000-000000016701',
  '00000000-0000-4000-8000-000000016704', '00000000-0000-4000-8000-000000016708',
  0, 100, null, 'r-checklist-bands', pg_catalog.gen_random_uuid(),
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

-- ---------------------------------------------------------------------------
-- persist_sourcing_run_chunk: one hidden, one match and one near_miss row
-- ---------------------------------------------------------------------------

select outcome, persisted_count, identity_conflict_count
from private.persist_sourcing_run_chunk(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid,
  ('[' ||
    '{"providerRank":1,"providerPersonId":"crust-hidden-1","linkedinUrl":null,"firstName":"Hidden","lastName":"Candidate","fullName":"Hidden Candidate","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Hidden Candidate"},"contentChecksum":"h111111111111111111111111111111111111111111111111111111111111111","signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"hidden","checklistEvidence":{"schemaVersion":1,"closeness":0,"requirements":[{"id":"r1","status":"fail","closeness":0,"evidence":{"employer":"Acme","months":2,"promotions":0,"truncated":false}}]}},' ||
    '{"providerRank":2,"providerPersonId":"crust-match-1","linkedinUrl":null,"firstName":"Match","lastName":"Candidate","fullName":"Match Candidate","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Match Candidate"},"contentChecksum":"m222222222222222222222222222222222222222222222222222222222222222","matchRank":1,"matchScore":92.5,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":1,"closeness":1,"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":24,"promotions":1,"truncated":false}}]}},' ||
    '{"providerRank":3,"providerPersonId":"crust-near-1","linkedinUrl":null,"firstName":"Near","lastName":"Miss","fullName":"Near Miss","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Near Miss"},"contentChecksum":"n333333333333333333333333333333333333333333333333333333333333333","matchRank":2,"matchScore":80,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"near_miss","checklistEvidence":{"schemaVersion":1,"closeness":0.75,"requirements":[{"id":"r1","status":"near","closeness":0.75,"evidence":{"employer":"Acme","months":10,"promotions":0,"truncated":false}}]}}' ||
  ']')::jsonb
) \gset chunk_

select is(
  :'chunk_outcome'::text || ':' || :'chunk_persisted_count'::integer || ':'
    || :'chunk_identity_conflict_count'::integer,
  'persisted:3:0',
  'all three rows persist with no identity conflicts'
);

select id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 1
\gset hidden_

select id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 2
\gset match_

select id from app.sourcing_run_results
where sourcing_run_id = :'claim_run_id'::uuid and provider_rank = 3
\gset near_

select is(
  (
    select eligibility || ':' || exclusion_reason || ':' || review_disposition
      || ':' || (candidacy_id is null)::text || ':' || (match_rank is null)::text
      || ':' || band
    from app.sourcing_run_results
    where id = :'hidden_id'::uuid
  ),
  'filtered:checklist_hidden:not_reviewable:true:true:hidden',
  'a hidden row is recorded filtered with no Candidacy and no rank'
);

select ok(
  (
    select eligibility = 'eligible' and candidacy_id is not null
      and match_rank = 1 and band = 'match'
    from app.sourcing_run_results
    where id = :'match_id'::uuid
  ),
  'a match row opens a Candidacy and carries its checklist rank'
);

select ok(
  (
    select eligibility = 'eligible' and candidacy_id is not null
      and match_rank = 2 and band = 'near_miss'
    from app.sourcing_run_results
    where id = :'near_id'::uuid
  ),
  'a near-miss row opens a Candidacy and carries its checklist rank too'
);

select is(
  (
    select evaluation_kind || ':' || tier::text || ':' || ranking_reason
    from app.candidate_evaluations
    where sourcing_run_result_id = :'match_id'::uuid
  ),
  'checklist:1:checklist_match',
  'the match row gets its own immutable checklist evaluation at tier 1'
);

select is(
  (
    select evaluation_kind || ':' || tier::text || ':' || ranking_reason
    from app.candidate_evaluations
    where sourcing_run_result_id = :'near_id'::uuid
  ),
  'checklist:2:checklist_near_miss',
  'the near-miss row gets its own immutable checklist evaluation at tier 2'
);

select ok(
  not exists (
    select 1 from app.candidate_evaluations
    where sourcing_run_result_id = :'hidden_id'::uuid
  ),
  'a hidden row never gets a checklist evaluation'
);

select is(
  (
    select current_tier::text || ':' || current_ranking_reason
    from app.candidacies
    where id = (
      select candidacy_id from app.sourcing_run_results where id = :'match_id'::uuid
    )
  ),
  '1:checklist_match',
  'the freshly opened match Candidacy carries the checklist projection'
);

-- Rejections: a hidden row may not carry a rank, and a scored row may not
-- omit its evidence. Both use the run's own real job/claim identity so the
-- call reaches the per-row validation loop instead of short-circuiting
-- 'stale' on an unrecognized job.
select throws_ok(
  pg_catalog.format(
    $sql$select * from private.persist_sourcing_run_chunk(
      %L::uuid, %L::uuid,
      '[{"providerRank":9,"providerPersonId":"crust-bad-1","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Bad Row","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"Bad Row"},"contentChecksum":"bad1111111111111111111111111111111111111111111111111111111111111","matchRank":1,"signalScores":{},"band":"hidden"}]'::jsonb
    )$sql$,
    :'request_job_id', :'claim_claim_token'
  ),
  '22023',
  'Sourcing run chunk row is missing a required field.',
  'a hidden row carrying a rank is refused'
);

select throws_ok(
  pg_catalog.format(
    $sql$select * from private.persist_sourcing_run_chunk(
      %L::uuid, %L::uuid,
      '[{"providerRank":9,"providerPersonId":"crust-bad-2","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Bad Row","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"Bad Row"},"contentChecksum":"bad2222222222222222222222222222222222222222222222222222222222222","matchRank":1,"matchScore":50,"signalScores":{},"band":"match"}]'::jsonb
    )$sql$,
    :'request_job_id', :'claim_claim_token'
  ),
  '22023',
  'Sourcing run chunk row is missing a required field.',
  'a match row with no checklist evidence is refused'
);

-- A hidden row keeps its per-requirement evidence too -- it is simply never
-- written anywhere, since the row opens no Candidacy and no evaluation --
-- so a hidden row omitting it is refused exactly like a scored row would be.
select throws_ok(
  pg_catalog.format(
    $sql$select * from private.persist_sourcing_run_chunk(
      %L::uuid, %L::uuid,
      '[{"providerRank":9,"providerPersonId":"crust-bad-3","linkedinUrl":null,"firstName":null,"lastName":null,"fullName":"Bad Row","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"fullName":"Bad Row"},"contentChecksum":"bad3333333333333333333333333333333333333333333333333333333333333","signalScores":{},"band":"hidden"}]'::jsonb
    )$sql$,
    :'request_job_id', :'claim_claim_token'
  ),
  '22023',
  'Sourcing run chunk row is missing a required field.',
  'a hidden row with no checklist evidence is refused'
);

-- The checklist strategy carries no judgement ranking criterion, so
-- completion moves the run straight to 'completed' rather than 'evaluating'.
-- Settling the page persisted, exhausted, stops the scan at the very next
-- claim; completing it under that stop reason is S2's own 6-arg door.
select outcome
from private.settle_sourcing_run_page(
  :'request_job_id'::uuid, :'claim_claim_token'::uuid, :'claim_page_id'::uuid,
  'persisted', 3, 1500, null, 'provider_exhausted', 3, null,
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

select is(:'completed_outcome'::text, 'completed', 'the checklist run completes outright with no judgement pass');

-- ---------------------------------------------------------------------------
-- load_sourcing_run_results_filtered_page: the band filter and run-wide
-- Match / Near-miss / Hidden counts, with the hidden row excluded from
-- rows, company options and totalCount regardless of p_band.
-- ---------------------------------------------------------------------------

select run_json, rows_json
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016702', '00000000-0000-4000-8000-000000016701',
  '00000000-0000-4000-8000-000000016704', :'claim_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'all'
) \gset all_

select is(
  :'all_run_json'::jsonb ->> 'kind', 'checklist',
  'a checklist run reports kind = checklist'
);

select is(
  (:'all_run_json'::jsonb ->> 'matchCount') || ':'
    || (:'all_run_json'::jsonb ->> 'nearMissCount') || ':'
    || (:'all_run_json'::jsonb ->> 'hiddenCount'),
  '1:1:1',
  'run-wide Match/Near-miss/Hidden counts are independent of the visible page'
);

select is(
  pg_catalog.jsonb_array_length(:'all_rows_json'::jsonb), 2,
  'the hidden row never reaches the results page regardless of band filter'
);

select is(
  (
    select pg_catalog.jsonb_agg(row_value ->> 'band' order by row_value ->> 'band')
    from pg_catalog.jsonb_array_elements(:'all_rows_json'::jsonb) as row_value
  ),
  '["match", "near_miss"]'::jsonb,
  'the visible page carries exactly the match and near-miss rows'
);

select rows_json
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016702', '00000000-0000-4000-8000-000000016701',
  '00000000-0000-4000-8000-000000016704', :'claim_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'near_miss'
) \gset near_page_

select is(
  (
    select row_value ->> 'displayedScore'
    from pg_catalog.jsonb_array_elements(:'near_page_rows_json'::jsonb) as row_value
  ),
  '60.0000',
  'a near-miss row''s displayed score is matchScore scaled by its evidence closeness'
);

select rows_json
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000016702', '00000000-0000-4000-8000-000000016701',
  '00000000-0000-4000-8000-000000016704', :'claim_run_id'::uuid, 1, 25,
  null, 'all', 'all'
) \gset wrapper_

select is(
  pg_catalog.jsonb_array_length(:'wrapper_rows_json'::jsonb), 2,
  'the rolling-compatibility 9-arg wrapper still returns every non-hidden row'
);

-- ---------------------------------------------------------------------------
-- redact_expired_filtered_profile_snapshots
-- ---------------------------------------------------------------------------

-- Backdate the hidden row's created_at past the 30-day retention window so
-- its snapshot -- referenced only by that one filtered row -- becomes
-- eligible.
update app.sourcing_run_results
set created_at = pg_catalog.transaction_timestamp() - interval '31 days'
where id = :'hidden_id'::uuid;

select redacted_count
from private.redact_expired_filtered_profile_snapshots(
  100, pg_catalog.transaction_timestamp()
) \gset redact_

select is(:'redact_redacted_count'::integer, 1, 'exactly the one eligible filtered snapshot is redacted');

select is(
  (
    select profile_json::text || ':' || (profile_redacted_at is not null)::text
    from app.person_profile_snapshots
    where id = (select profile_snapshot_id from app.sourcing_run_results where id = :'hidden_id'::uuid)
  ),
  '{"redacted": true}:true',
  'the redacted snapshot''s profile_json becomes the content-free marker'
);

select is(
  (
    select profile_redacted_at is null
    from app.person_profile_snapshots
    where id = (select profile_snapshot_id from app.sourcing_run_results where id = :'match_id'::uuid)
  ),
  true,
  'the match row''s snapshot -- still referenced by a live evaluation -- is never redacted'
);

select profile_snapshot_id from app.sourcing_run_results where id = :'near_id'::uuid
\gset near_snapshot_

select throws_ok(
  pg_catalog.format(
    $sql$update app.person_profile_snapshots set full_name = 'Someone Else' where id = %L$sql$,
    :'near_snapshot_profile_snapshot_id'
  ),
  '55000',
  'Person profile snapshot content is immutable.',
  'a non-redaction column stays immutable through the narrowed trigger'
);

select * from finish();
rollback;
