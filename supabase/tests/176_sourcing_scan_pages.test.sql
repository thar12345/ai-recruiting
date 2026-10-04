-- S2 (PRO-301): a checklist run scans provider pages until it reaches its
-- requested match count, exhausts the pool, or hits the page or credit cap.
-- Proves the new sourcing_run_pages doors, the 11-arg request door's
-- legacy/checklist branching, the 6-arg completion door's run-wide re-rank,
-- the resume matrix, cross-page duplicate handling and the two backstop
-- stop reasons (page cap, credit cap).
begin;

select plan(57);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260926120000'
      and revision.minimum_runtime_revision = '20260926120000'
      and revision.release_sha is null
  ),
  'the sourcing scan pages revision is additive over the checklist bands floor'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_class as table_row
    join pg_catalog.pg_namespace as schema_row
      on schema_row.oid = table_row.relnamespace
    where schema_row.nspname = 'app' and table_row.relname = 'sourcing_run_pages'
  ),
  'app.sourcing_run_pages exists'
);

select is(
  (
    select pg_catalog.array_agg(column_row.attname::text order by column_row.attname)
    from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.sourcing_runs'::regclass
      and column_row.attname in (
        'requested_match_count', 'page_size', 'scanned_count', 'match_count',
        'near_miss_count', 'hidden_count', 'pool_total_count',
        'credit_cap_milli', 'stop_reason'
      )
      and column_row.attnum > 0
      and not column_row.attisdropped
  ),
  array[
    'credit_cap_milli', 'hidden_count', 'match_count', 'near_miss_count',
    'page_size', 'pool_total_count', 'requested_match_count', 'scanned_count',
    'stop_reason'
  ]::text[],
  'every new sourcing_runs scan column exists'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one active Role with a checklist strategy version
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000017601');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000017602',
  '00000000-0000-4000-8000-000000017601',
  'scan-pages-fixture@example.com',
  'Scan Pages CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000017603',
  'Scan Pages Fixture',
  'scan-pages-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000017602'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000017604',
  '00000000-0000-4000-8000-000000017603',
  'Scan Pages Role',
  'active'::app.role_status,
  'America/New_York',
  '00000000-0000-4000-8000-000000017602'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000017605',
  '00000000-0000-4000-8000-000000017604'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000017606',
  '00000000-0000-4000-8000-000000017605',
  1, 'human_edit'::app.brain_version_source, 1,
  'scan-pages-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000017602'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000017606',
  latest_approved_version_id = '00000000-0000-4000-8000-000000017606'
where id = '00000000-0000-4000-8000-000000017605';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000017607',
  '00000000-0000-4000-8000-000000017604',
  '00000000-0000-4000-8000-000000017608',
  '00000000-0000-4000-8000-000000017608'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000017608',
  '00000000-0000-4000-8000-000000017607',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000017606',
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme',
  'No preferences yet',
  'Synthetic S2 scan fixture.',
  '00000000-0000-4000-8000-000000017602'
);

-- ---------------------------------------------------------------------------
-- request_sourcing_run: legacy vs. checklist branching
-- ---------------------------------------------------------------------------

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604', '00000000-0000-4000-8000-000000017608',
  0, 100, null, 'r-checklist-no-params', pg_catalog.gen_random_uuid(),
  null, null
) \gset missing_params_

select is(
  :'missing_params_outcome'::text, 'invalid_request',
  'a checklist strategy refuses a request with no requested match count or credit cap'
);

select outcome, run_id, job_id, run_number
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604', '00000000-0000-4000-8000-000000017608',
  0, 100, null, 'r-scan-1', pg_catalog.gen_random_uuid(),
  50, 30000
) \gset request_

select is(:'request_outcome'::text, 'created', 'a checklist request with both params creates a scan run');

select is(
  (select job_type from app.job_runs where id = :'request_job_id'::uuid),
  'execute-sourcing-scan-v1',
  'the created job is execute-sourcing-scan-v1'
);

select is(
  (
    select event_type from app.outbox_events
    where aggregate_id = :'request_run_id'::uuid
  ),
  'provena/sourcing-scan.requested.v1',
  'the outbox row is sourcing-scan.requested.v1'
);

select is(
  (
    select requested_match_count::text || ':' || page_size::text || ':'
      || credit_cap_milli::text || ':' || requested_batch_size::text
    from app.sourcing_runs where id = :'request_run_id'::uuid
  ),
  '50:100:30000:100',
  'the run carries the requested match count, fixed page size, credit cap and a 100 requested_batch_size'
);

-- Replaying the same idempotency key returns the original run without a
-- second row.
select outcome, run_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604', '00000000-0000-4000-8000-000000017608',
  0, 100, null, 'r-scan-1', pg_catalog.gen_random_uuid(),
  50, 30000
) \gset replay_

select is(
  :'replay_outcome'::text || ':' || :'replay_run_id'::text,
  'replayed:' || :'request_run_id'::text,
  'the same idempotency key replays the original checklist request'
);

-- A changed requested match count under the same key conflicts.
select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604', '00000000-0000-4000-8000-000000017608',
  0, 100, null, 'r-scan-1', pg_catalog.gen_random_uuid(),
  100, 30000
) \gset conflict_

select is(
  :'conflict_outcome'::text, 'idempotency_conflict',
  'a changed requested match count under the same idempotency key conflicts'
);

-- ---------------------------------------------------------------------------
-- claim_sourcing_run refuses a paged job outright
-- ---------------------------------------------------------------------------

select outcome
from private.claim_sourcing_run(:'request_job_id'::uuid)
\gset legacy_claim_

select is(
  :'legacy_claim_outcome'::text, 'not_found',
  'claim_sourcing_run refuses a job whose run is paged'
);

-- ---------------------------------------------------------------------------
-- claim_sourcing_run_page: ordinal 2 first is refused
-- ---------------------------------------------------------------------------

select outcome
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 2)
\gset ordinal2_first_

select is(
  :'ordinal2_first_outcome'::text, 'not_found',
  'claiming ordinal 2 before ordinal 1 is refused'
);

-- ---------------------------------------------------------------------------
-- claim_sourcing_run_page: ordinal 1 transitions run/job and returns a page
-- ---------------------------------------------------------------------------

select outcome, job_id, run_id, role_id, company_id, page_id, page_ordinal,
  page_size, coalesce(cursor_in, '<null>') as cursor_in_display, claim_token,
  remaining_credit_milli
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 1)
\gset page1_

select is(
  :'page1_outcome'::text || ':' || :'page1_page_ordinal'::text || ':'
    || :'page1_page_size'::text || ':' || :'page1_cursor_in_display'::text,
  'page:1:100:<null>',
  'the first page claim returns ordinal 1, page size 100 and no cursor'
);

select is(
  :'page1_remaining_credit_milli'::integer, 30000,
  'S7: the first page claim returns the whole credit cap as its remaining budget'
);

select is(
  (select status from app.sourcing_runs where id = :'request_run_id'::uuid),
  'running',
  'the run moves to running on the first page claim'
);

select ok(
  (
    select next_allowed_at >= last_admitted_at + interval '2 seconds'
    from app.crust_token_rate_gate where singleton
  ),
  'the 30 rpm gate advances next_allowed_at by 2 seconds per admission'
);

-- Reset the shared account-wide gate so the remaining scenarios in this
-- file -- each their own run, admitted in immediate succession -- are not
-- spuriously blocked by the very spacing just proven above, following
-- 42_crust_capability_controls.test.sql's own reset idiom.
update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select is(
  (select status from app.job_runs where id = :'request_job_id'::uuid),
  'processing',
  'the job moves to processing on the first page claim'
);

select is(
  (
    select status from app.sourcing_run_pages
    where id = :'page1_page_id'::uuid
  ),
  'claimed',
  'the page row starts claimed'
);

-- Re-claiming the same ordinal while still claimed rotates the token and
-- returns the same page (resume: a crash between claim and dispatch).
select outcome, page_id, claim_token, remaining_credit_milli
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 1)
\gset page1_resume_

select is(
  :'page1_resume_outcome'::text || ':' || :'page1_resume_page_id'::text,
  'page:' || :'page1_page_id'::text,
  'resuming a still-claimed page returns the same page id'
);

select isnt(
  :'page1_resume_claim_token'::text, :'page1_claim_token'::text,
  'resuming a claimed page rotates the job claim token'
);

select is(
  :'page1_resume_remaining_credit_milli'::integer, 30000,
  'S7: resuming a claimed page returns the same remaining budget'
);

-- ---------------------------------------------------------------------------
-- mark_sourcing_run_page_dispatched
-- ---------------------------------------------------------------------------

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'request_job_id'::uuid, :'page1_resume_claim_token'::uuid, :'page1_page_id'::uuid
) \gset dispatch1_

select is(:'dispatch1_outcome'::text, 'dispatched', 'the first page dispatches');

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'request_job_id'::uuid, :'page1_resume_claim_token'::uuid, :'page1_page_id'::uuid
) \gset dispatch1_replay_

select is(:'dispatch1_replay_outcome'::text, 'replayed', 'a repeated dispatch mark replays');

-- ---------------------------------------------------------------------------
-- persist_sourcing_run_chunk: one match row, plus a cross-page duplicate
-- attempt (same identity twice in one chunk is fine -- provider_rank dedupe
-- already covers that; the run-wide person dedupe is exercised below across
-- two pages).
-- ---------------------------------------------------------------------------

select outcome, persisted_count, run_duplicate_count
from private.persist_sourcing_run_chunk(
  :'request_job_id'::uuid, :'page1_resume_claim_token'::uuid,
  '[{"providerRank":1,"providerPersonId":"crust-scan-1","linkedinUrl":null,"firstName":"Match","lastName":"One","fullName":"Match One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Match One"},"contentChecksum":"s111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":90,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":1,"closeness":1,"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":24,"promotions":1,"truncated":false}}]}}]'::jsonb
) \gset chunk1_

select is(
  :'chunk1_outcome'::text || ':' || :'chunk1_persisted_count'::text || ':'
    || :'chunk1_run_duplicate_count'::text,
  'persisted:1:0',
  'the first page persists its one match row with no run duplicates yet'
);

-- ---------------------------------------------------------------------------
-- settle_sourcing_run_page: persisted, deriving run totals
-- ---------------------------------------------------------------------------

select outcome, scanned_count, match_count, near_miss_count, hidden_count
from private.settle_sourcing_run_page(
  :'request_job_id'::uuid, :'page1_resume_claim_token'::uuid, :'page1_page_id'::uuid,
  'persisted', 1, 1000, null, 'provider_exhausted', 1, null,
  '[{"id":"r1","passedCount":1}]'::jsonb
) \gset settle1_

select is(
  :'settle1_outcome'::text || ':' || :'settle1_scanned_count'::text || ':'
    || :'settle1_match_count'::text || ':' || :'settle1_near_miss_count'::text
    || ':' || :'settle1_hidden_count'::text,
  'persisted:1:1:0:0',
  'settling the first page derives run-wide scanned/match/near-miss/hidden counts'
);

select is(
  (select credits_used_milli from app.sourcing_runs where id = :'request_run_id'::uuid),
  1000::bigint,
  'the run''s credits_used_milli is the sum over persisted pages'
);

-- Settling the same page again replays without writing twice.
select outcome
from private.settle_sourcing_run_page(
  :'request_job_id'::uuid, :'page1_resume_claim_token'::uuid, :'page1_page_id'::uuid,
  'persisted', 1, 1000, null, 'provider_exhausted', 1, null,
  '[{"id":"r1","passedCount":1}]'::jsonb
) \gset settle1_replay_

select is(:'settle1_replay_outcome'::text, 'replayed', 'settling an already-settled page replays');

-- Re-claiming ordinal 1 now reads already_persisted.
select outcome
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 1)
\gset page1_already_

select is(
  :'page1_already_outcome'::text, 'already_persisted',
  'claiming the now-persisted ordinal 1 again reads already_persisted'
);

-- ---------------------------------------------------------------------------
-- claim_sourcing_run_page: ordinal 2 stops on pool_exhausted (the previous
-- page's cursor_state was provider_exhausted).
-- ---------------------------------------------------------------------------

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'request_job_id'::uuid, 2)
\gset page2_

select is(
  :'page2_outcome'::text || ':' || :'page2_stop_reason'::text,
  'stop:pool_exhausted',
  'the second page claim stops on pool_exhausted'
);

-- ---------------------------------------------------------------------------
-- complete_sourcing_run (6-arg): completes with the stop reason, re-ranking
-- run-wide.
-- ---------------------------------------------------------------------------

select outcome, run_id, net_new_count
from private.complete_sourcing_run(
  :'request_job_id'::uuid, :'page2_claim_token'::uuid, 0, 0, null, 'pool_exhausted'
) \gset complete_

select is(:'complete_outcome'::text, 'completed', 'the scan completes on the stop reason');

select is(
  (
    select status::text || ':' || stop_reason || ':' || returned_count::text
    from app.sourcing_runs where id = :'request_run_id'::uuid
  ),
  'completed:pool_exhausted:1',
  'the run settles completed with its stop reason and returned_count = scanned_count'
);

select is(
  (
    select match_rank from app.sourcing_run_results
    where sourcing_run_id = :'request_run_id'::uuid and provider_rank = 1
  ),
  1,
  'the sole eligible row keeps match_rank 1 after the run-wide re-rank'
);

-- dead_letter_sourcing_scan on an already-succeeded job replays.
select outcome
from private.dead_letter_sourcing_scan(:'request_job_id'::uuid)
\gset dead_letter_

select is(:'dead_letter_outcome'::text, 'replayed', 'dead-lettering an already-completed scan job replays');

-- ---------------------------------------------------------------------------
-- Cross-page duplicate: a second run whose two pages both return the same
-- person is skipped and counted on the second page.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604', '00000000-0000-4000-8000-000000017608',
  0, 100, null, 'r-scan-dup', pg_catalog.gen_random_uuid(),
  200, 30000
) \gset dup_request_

select claim_token, page_id
from private.claim_sourcing_run_page(:'dup_request_job_id'::uuid, 1)
\gset dup_page1_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'dup_request_job_id'::uuid, :'dup_page1_claim_token'::uuid, :'dup_page1_page_id'::uuid
) \gset dup_dispatch1_

select outcome
from private.persist_sourcing_run_chunk(
  :'dup_request_job_id'::uuid, :'dup_page1_claim_token'::uuid,
  '[{"providerRank":1,"providerPersonId":"crust-scan-dup","linkedinUrl":null,"firstName":"Dup","lastName":"One","fullName":"Dup One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Dup One"},"contentChecksum":"d111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":90,"signalScores":{"schemaVersion1":1,"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":1,"closeness":1,"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":24,"promotions":1,"truncated":false}}]}}]'::jsonb
) \gset dup_chunk1_

select outcome
from private.settle_sourcing_run_page(
  :'dup_request_job_id'::uuid, :'dup_page1_claim_token'::uuid, :'dup_page1_page_id'::uuid,
  'persisted', 100, 3000, 'cursor-2', 'more_available', null, null,
  '[{"id":"r1","passedCount":1}]'::jsonb
) \gset dup_settle1_

update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select claim_token, page_id, cursor_in
from private.claim_sourcing_run_page(:'dup_request_job_id'::uuid, 2)
\gset dup_page2_

select is(:'dup_page2_cursor_in'::text, 'cursor-2', 'the second page carries the first page''s next_cursor');

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'dup_request_job_id'::uuid, :'dup_page2_claim_token'::uuid, :'dup_page2_page_id'::uuid
) \gset dup_dispatch2_

-- Same provider person id, a different provider_rank (page 2's own local
-- rank 101, continuing the run-wide sequence).
select outcome, persisted_count, run_duplicate_count
from private.persist_sourcing_run_chunk(
  :'dup_request_job_id'::uuid, :'dup_page2_claim_token'::uuid,
  '[{"providerRank":101,"providerPersonId":"crust-scan-dup","linkedinUrl":null,"firstName":"Dup","lastName":"One","fullName":"Dup One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Dup One"},"contentChecksum":"d222222222222222222222222222222222222222222222222222222222222222","matchRank":101,"matchScore":85,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":1,"closeness":1,"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":30,"promotions":1,"truncated":false}}]}}]'::jsonb
) \gset dup_chunk2_

select is(
  :'dup_chunk2_outcome'::text || ':' || :'dup_chunk2_persisted_count'::text || ':'
    || :'dup_chunk2_run_duplicate_count'::text,
  'persisted:0:1',
  'the same person on a second page is skipped and counted as a run duplicate, not a 23505'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'dup_request_run_id'::uuid
  ),
  1,
  'only one sourcing_run_results row exists for the person across both pages'
);

select outcome
from private.settle_sourcing_run_page(
  :'dup_request_job_id'::uuid, :'dup_page2_claim_token'::uuid, :'dup_page2_page_id'::uuid,
  'persisted', 1, 3000, null, 'provider_exhausted', null, null,
  '[{"id":"r1","passedCount":1}]'::jsonb
) \gset dup_settle2_

update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'dup_request_job_id'::uuid, 3)
\gset dup_page3_

select outcome
from private.complete_sourcing_run(
  :'dup_request_job_id'::uuid, :'dup_page3_claim_token'::uuid, 0, 0, null,
  :'dup_page3_stop_reason'::text
) \gset dup_complete_

select is(
  :'dup_complete_outcome'::text, 'completed',
  'the cross-page duplicate run completes cleanly, freeing the Role for the next request'
);

-- ---------------------------------------------------------------------------
-- page_cap: page 21 is claimable; forty persisted pages force ordinal 41 to
-- stop.
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261006000000'
      and revision.minimum_runtime_revision = '20261006000000'
      and revision.release_sha is null
  ),
  'the forty-page cap revision raises the runtime floor to itself'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_proc as proc
    where proc.oid = 'private.claim_sourcing_run_page(uuid,integer)'::pg_catalog.regprocedure
      and proc.prosecdef
      and proc.provolatile = 'v'
      and proc.proconfig = array['search_path=""']
  )
  and pg_catalog.has_function_privilege(
    'provena_worker', 'private.claim_sourcing_run_page(uuid,integer)', 'execute'
  )
  and not pg_catalog.has_function_privilege(
    'provena_web', 'private.claim_sourcing_run_page(uuid,integer)', 'execute'
  ),
  'the replaced claim door is still a volatile security-definer function with an empty search path that only the worker may execute'
);

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604', '00000000-0000-4000-8000-000000017608',
  0, 100, null, 'r-scan-page-cap', pg_catalog.gen_random_uuid(),
  200, 1000000
) \gset cap_request_

update app.sourcing_runs
set status = 'running'::app.run_status, started_at = pg_catalog.transaction_timestamp()
where id = :'cap_request_run_id'::uuid;

update app.job_runs
set status = 'processing'::app.work_status,
  started_at = pg_catalog.transaction_timestamp(),
  claim_token = pg_catalog.gen_random_uuid(),
  lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
where id = :'cap_request_job_id'::uuid;

insert into app.sourcing_run_pages (
  sourcing_run_id, page_ordinal, status, settled_at, returned_count,
  credits_used_milli, cursor_out, cursor_state
)
select :'cap_request_run_id'::uuid, ordinal, 'persisted', pg_catalog.transaction_timestamp(),
  100, 3000, 'cursor-' || ordinal, 'more_available'
from pg_catalog.generate_series(1, 20) as ordinal;

update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select outcome, page_ordinal
from private.claim_sourcing_run_page(:'cap_request_job_id'::uuid, 21)
\gset page21_

select is(
  :'page21_outcome'::text || ':' || :'page21_page_ordinal'::text,
  'page:21',
  'the twenty-first page is claimable under a forty-page cap'
);

update app.sourcing_run_pages
set status = 'persisted', settled_at = pg_catalog.transaction_timestamp(),
  returned_count = 100, credits_used_milli = 3000, cursor_out = 'cursor-21',
  cursor_state = 'more_available'
where sourcing_run_id = :'cap_request_run_id'::uuid and page_ordinal = 21;

insert into app.sourcing_run_pages (
  sourcing_run_id, page_ordinal, status, settled_at, returned_count,
  credits_used_milli, cursor_out, cursor_state
)
select :'cap_request_run_id'::uuid, ordinal, 'persisted', pg_catalog.transaction_timestamp(),
  100, 3000, 'cursor-' || ordinal, 'more_available'
from pg_catalog.generate_series(22, 40) as ordinal;

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'cap_request_job_id'::uuid, 41)
\gset page_cap_

select is(
  :'page_cap_outcome'::text || ':' || :'page_cap_stop_reason'::text,
  'stop:page_cap',
  'the forty-first page claim stops on page_cap'
);

select outcome
from private.complete_sourcing_run(
  :'cap_request_job_id'::uuid, :'page_cap_claim_token'::uuid, 0, 0, null, 'page_cap'
) \gset page_cap_complete_

select is(
  :'page_cap_complete_outcome'::text, 'completed',
  'the page-cap run completes cleanly, freeing the Role for the next request'
);

-- ---------------------------------------------------------------------------
-- credit_cap: an exhausted credit budget stops the very first page.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604', '00000000-0000-4000-8000-000000017608',
  0, 100, null, 'r-scan-credit-cap', pg_catalog.gen_random_uuid(),
  200, 1000
) \gset credit_request_

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'credit_request_job_id'::uuid, 1)
\gset credit_cap_

select is(
  :'credit_cap_outcome'::text || ':' || :'credit_cap_stop_reason'::text,
  'stop:credit_cap',
  'a credit cap below the first page''s assumed price stops before ordinal 1 is ever claimed'
);

select is(
  exists (
    select 1 from app.sourcing_run_pages
    where sourcing_run_id = :'credit_request_run_id'::uuid
  ),
  false,
  'no page row is ever inserted for a run that stops on credit_cap at ordinal 1'
);

select outcome
from private.complete_sourcing_run(
  :'credit_request_job_id'::uuid, :'credit_cap_claim_token'::uuid, 0, 0, null,
  'credit_cap'
) \gset credit_complete_

select is(
  :'credit_complete_outcome'::text, 'completed',
  'the credit-cap run completes cleanly'
);

-- ---------------------------------------------------------------------------
-- load_sourcing_workspace: scan progress and per-requirement pass counts
-- ---------------------------------------------------------------------------

select latest_run_json
from private.load_sourcing_workspace(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604'
) \gset workspace_

select is(
  (:'workspace_latest_run_json'::jsonb ->> 'stopReason'),
  'credit_cap',
  'the workspace reports the newest run''s own stop reason'
);

-- ---------------------------------------------------------------------------
-- PRO-302 S3 follow-up: the credit cap comparison includes company-facts
-- spend, not only the people-search total, and load_sourcing_workspace
-- exposes that spend for the Run card. One already-persisted page carries a
-- modest people-search cost that alone would leave headroom under the cap;
-- the run's own company_credits_used_milli (as `record_company_credits_used`
-- would have accumulated it) pushes the running total over the cap by
-- itself.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604', '00000000-0000-4000-8000-000000017608',
  0, 100, null, 'r-scan-company-credit-cap', pg_catalog.gen_random_uuid(),
  200, 65000
) \gset company_credit_request_

update app.sourcing_runs
set status = 'running'::app.run_status, started_at = pg_catalog.transaction_timestamp(),
  credits_used_milli = 3000, company_credits_used_milli = 60000
where id = :'company_credit_request_run_id'::uuid;

update app.job_runs
set status = 'processing'::app.work_status,
  started_at = pg_catalog.transaction_timestamp(),
  claim_token = pg_catalog.gen_random_uuid(),
  lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
where id = :'company_credit_request_job_id'::uuid;

insert into app.sourcing_run_pages (
  sourcing_run_id, page_ordinal, status, settled_at, returned_count,
  credits_used_milli, company_credits_used_milli, cursor_out, cursor_state
) values (
  :'company_credit_request_run_id'::uuid, 1, 'persisted',
  pg_catalog.transaction_timestamp(), 100, 3000, 60000, 'cursor-1', 'more_available'
);

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'company_credit_request_job_id'::uuid, 2)
\gset company_credit_cap_

select is(
  :'company_credit_cap_outcome'::text || ':' || :'company_credit_cap_stop_reason'::text,
  'stop:credit_cap',
  'company-facts spend alone pushes a run over its credit cap even though the people-search total and next page''s price estimate stay well under it'
);

select outcome
from private.complete_sourcing_run(
  :'company_credit_request_job_id'::uuid, :'company_credit_cap_claim_token'::uuid, 0, 0,
  null, 'credit_cap'
) \gset company_credit_complete_

select is(
  :'company_credit_complete_outcome'::text, 'completed',
  'the company-credit-cap run completes cleanly, freeing the Role for the next request'
);

select latest_run_json
from private.load_sourcing_workspace(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604'
) \gset company_credit_workspace_

select is(
  (:'company_credit_workspace_latest_run_json'::jsonb ->> 'companyCreditsUsedMilli'),
  '60000',
  'load_sourcing_workspace exposes the run''s accumulated company-facts credit spend'
);

-- ---------------------------------------------------------------------------
-- S7 (PRO-306): a page claim returns the credit-cap headroom before that
-- page's own people search, net of people-search spend, company-facts spend
-- and the conservative price of every persisted page whose cost the provider
-- never reported -- the same arithmetic the credit_cap stop uses -- so the
-- worker can budget company-facts spend without overshooting the cap.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604', '00000000-0000-4000-8000-000000017608',
  0, 100, null, 'r-scan-remaining-budget', pg_catalog.gen_random_uuid(),
  200, 40000
) \gset budget_request_

update app.sourcing_runs
set status = 'running'::app.run_status, started_at = pg_catalog.transaction_timestamp(),
  credits_used_milli = 3000, company_credits_used_milli = 5000
where id = :'budget_request_run_id'::uuid;

update app.job_runs
set status = 'processing'::app.work_status,
  started_at = pg_catalog.transaction_timestamp(),
  claim_token = pg_catalog.gen_random_uuid(),
  lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
where id = :'budget_request_job_id'::uuid;

insert into app.sourcing_run_pages (
  sourcing_run_id, page_ordinal, status, settled_at, returned_count,
  credits_used_milli, company_credits_used_milli, cursor_out, cursor_state
) values
  (:'budget_request_run_id'::uuid, 1, 'persisted',
   pg_catalog.transaction_timestamp(), 100, 3000, 5000, 'cursor-1', 'more_available'),
  (:'budget_request_run_id'::uuid, 2, 'persisted',
   pg_catalog.transaction_timestamp(), 100, null, 0, 'cursor-2', 'more_available');

update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select outcome, remaining_credit_milli
from private.claim_sourcing_run_page(:'budget_request_job_id'::uuid, 3)
\gset budget_claim_

select is(
  :'budget_claim_outcome'::text || ':' || :'budget_claim_remaining_credit_milli'::text,
  'page:29000',
  'S7: the remaining budget is the 40000 cap less 3000 people-search, 5000 company-facts and one unreported page priced at 3000'
);

update app.sourcing_runs
set company_credits_used_milli = 36500
where id = :'budget_request_run_id'::uuid;

-- The claimed third page is still resumable; re-claiming it after the
-- company-facts spend grew reads the smaller headroom, clamped at zero.
select outcome, remaining_credit_milli
from private.claim_sourcing_run_page(:'budget_request_job_id'::uuid, 3)
\gset budget_resume_

select is(
  :'budget_resume_outcome'::text || ':' || :'budget_resume_remaining_credit_milli'::text,
  'page:0',
  'S7: a resumed page claim reads the current headroom, clamped at zero rather than negative'
);

update app.job_runs
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = :'budget_request_job_id'::uuid;

select outcome
from private.dead_letter_sourcing_scan(
  :'budget_request_job_id'::uuid, 'provider_rate_limited'
) \gset budget_dead_letter_

select is(
  :'budget_dead_letter_outcome'::text, 'dead_lettered',
  'S7: the budget scenario''s run is dead-lettered to free the Role for the next scenario'
);

-- ---------------------------------------------------------------------------
-- dead_letter_sourcing_scan (2-arg): a rate-gate horizon overrun settles the
-- run failed under the given provider_rate_limited code, not the default
-- workflow_retries_exhausted the 1-arg call still records.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017602', '00000000-0000-4000-8000-000000017601',
  '00000000-0000-4000-8000-000000017604', '00000000-0000-4000-8000-000000017608',
  0, 100, null, 'r-scan-rate-limited', pg_catalog.gen_random_uuid(),
  200, 30000
) \gset rate_limited_request_

update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select outcome
from private.claim_sourcing_run_page(:'rate_limited_request_job_id'::uuid, 1)
\gset rate_limited_claim_

select is(
  :'rate_limited_claim_outcome'::text, 'page',
  'the rate-limited scenario claims its first page normally before the gate would hold'
);

-- The worker only gives up after waiting out the gate for up to ten
-- minutes, comfortably longer than the 180-second lease the claim above
-- just set; age it to prove dead-lettering does not read as busy against
-- its own now-expired lease.
update app.job_runs
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 second'
where id = :'rate_limited_request_job_id'::uuid;

select throws_ok(
  pg_catalog.format(
    'select * from private.dead_letter_sourcing_scan(%L::uuid, %L)',
    :'rate_limited_request_job_id', 'not_a_real_code'
  ),
  '22023',
  'Sourcing scan dead-letter failure code is invalid.',
  'an unrecognised failure code is refused before anything is dead-lettered'
);

select outcome
from private.dead_letter_sourcing_scan(
  :'rate_limited_request_job_id'::uuid, 'provider_rate_limited'
) \gset rate_limited_dead_letter_

select is(
  :'rate_limited_dead_letter_outcome'::text, 'dead_lettered',
  'the 2-arg door dead-letters a still-running scan'
);

select is(
  (
    select status::text || ':' || stop_reason || ':' || failure_code
    from app.sourcing_runs where id = :'rate_limited_request_run_id'::uuid
  ),
  'failed:failed:provider_rate_limited',
  'the run settles failed with the given provider_rate_limited failure code, not the default'
);

select is(
  (select error_code from app.job_runs where id = :'rate_limited_request_job_id'::uuid),
  'provider_rate_limited',
  'the job record carries the same given failure code'
);

select * from finish();
rollback;
